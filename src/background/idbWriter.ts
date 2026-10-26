import type { ReviewQuality, Word } from '../db/types';

/**
 * Service Worker 里的「裸 IndexedDB」写入器。
 *
 * 为什么不用 Dexie？
 *  Dexie 本身在 MV3 的 Service Worker 里能跑，但会额外引入约 60KB 运行时依赖，
 *  且它的一些特性（liveQuery / 事务自动重放）在无页面环境下没有意义。
 *  这里只做两件非常确定的事：**插一个词** 和 **数一下到期数量**，
 *  用原生 IndexedDB 几十行就能写完，还顺手避免了依赖风险。
 *
 * 为什么必须和 Dexie 的库/表/索引保持一致？
 *  Dexie 建出来的底层 IndexedDB 结构就是普通的 objectStore + index：
 *   - 数据库名   = DB_NAME常量（'word-buddy'）
 *   - 版本       = 1（必须与 src/db/db.ts 的 version(1) 一致）
 *   - 表/索引名  = 'words' / 'reviewLogs'，索引 '[word+dateTag]'、'nextReviewDate'
 *  因此这里写入的记录，Popup 里的 Dexie 能立刻读到，反之亦然。
 */

const DB_NAME = 'word-buddy';
const DB_VERSION = 1;
const STORE = 'words';
const IDX_WORD_DATETAG = '[word+dateTag]';
const IDX_NEXT_REVIEW = 'nextReviewDate';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      // 正常情况下不会触发（库已由 Dexie 建好）；这里兜底防止在全新环境里崩掉
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
        store.createIndex('word', 'word', { unique: false });
        store.createIndex('dateTag', 'dateTag', { unique: false });
        store.createIndex('tags', 'tags', { unique: false, multiEntry: true });
        store.createIndex(IDX_NEXT_REVIEW, IDX_NEXT_REVIEW, { unique: false });
        store.createIndex(IDX_WORD_DATETAG, ['word', 'dateTag'], { unique: false });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
        store.createIndex('lapses', 'lapses', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('indexedDB.open failed'));
    request.onblocked = () => reject(new Error('indexedDB.open blocked by another connection'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
    tx.onerror = () => reject(tx.error ?? new Error('transaction error'));
  });
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('idb request failed'));
  });
}

/** 词条归一化（与 src/shared/text.ts 的 normalizeWord 保持一致） */
export function normalizeTerm(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** 新词的 SM-2 初始状态（与 src/db/wordRepo.ts 的 INITIAL_SRS 保持一致） */
const INITIAL_SRS = {
  repetitions: 0,
  interval: 0,
  easeFactor: 2.5,
  lapses: 0,
  sentencePassCount: 0,
} as const;

export interface PendingCapture {
  word: string;
  display?: string;
  tags?: string[];
  url?: string;
  pageTitle?: string;
}

export type SaveOutcome = 'created' | 'merged' | 'skipped';

export interface SaveResult extends Record<string, unknown> {
  outcome: SaveOutcome;
  id?: number;
}

/**
 * 写入一个划词（同一天重复 -> 合并标签，不重复建条目）。
 * 任何异常都向上抛，由调用方降级到「待收录队列」。
 */
export async function saveCapturedWord(capture: PendingCapture): Promise<SaveResult> {
  const word = normalizeTerm(capture.word);
  if (!word) throw new Error('empty word');

  const dateTag = todayKey();
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const existing = await requestToPromise(
      store.index(IDX_WORD_DATETAG).get(IDBKeyRange.only([word, dateTag])),
    );

    if (existing) {
      const tags = mergeTags((existing as Word).tags ?? [], capture.tags ?? []);
      if (tags.length === ((existing as Word).tags ?? []).length) {
        await txDone(tx);
        return { outcome: 'skipped', id: (existing as Word).id };
      }
      (existing as Word).tags = tags;
      (existing as Word).updatedAt = Date.now();
      store.put(existing);
      await txDone(tx);
      return { outcome: 'merged', id: (existing as Word).id };
    }

    const now = Date.now();
    const entity: Word = {
      word,
      display: capture.display?.trim() || capture.word.trim(),
      meanings: [],
      dateTag,
      tags: mergeTags(capture.tags ?? [], []),
      source: 'web',
      createdAt: now,
      updatedAt: now,
      ...INITIAL_SRS,
      nextReviewDate: dateTag,
    };
    const key = await requestToPromise(store.add(entity));
    await txDone(tx);
    return { outcome: 'created', id: Number(key) };
  } finally {
    db.close();
  }
}

/** 到期数量（nextReviewDate <= today），用于刷新徽章 */
export async function countDueWords(today = todayKey()): Promise<number> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE, 'readonly');
    const store = tx.objectStore(STORE);
    const count = await requestToPromise(
      store.index(IDX_NEXT_REVIEW).count(IDBKeyRange.upperBound(today)),
    );
    await txDone(tx);
    return count;
  } finally {
    db.close();
  }
}

function todayKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 与 src/db/wordRepo.ts 的 mergeTags 行为一致：去重（大小写不敏感）+ 保留首次出现形式 */
function mergeTags(a: string[], b: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of [...a, ...b]) {
    const t = tag.trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

export type { ReviewQuality };
