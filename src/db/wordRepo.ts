import { db } from './db';
import type { NewWordInput, ReviewFilter, ReviewLog, Word } from './types';
import { normalizeWord } from '../shared/text';
import { toDateKey } from '../shared/date';

/**
 * 数据访问层（Repository）。
 * 所有 IndexedDB 读写都必须经过这里，业务层与 UI 层不允许直接 import db。
 */

/** 新词的初始 SM-2 参数：当天录入当天即可复习 */
const INITIAL_SRS = {
  repetitions: 0,
  interval: 0,
  easeFactor: 2.5,
  lapses: 0,
  sentencePassCount: 0,
} as const;

/** 归一化 + 合并标签 */
function mergeTags(a: string[] = [], b: string[] = []): string[] {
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

function buildWord(input: NewWordInput, now = Date.now()): Word {
  const word = normalizeWord(input.word);
  return {
    word,
    display: input.display?.trim() || input.word.trim(),
    phonetic: input.phonetic,
    meanings: input.meanings ?? [],
    example: input.example,
    dateTag: input.dateTag,
    tags: mergeTags(input.tags),
    source: input.source ?? 'manual',
    createdAt: now,
    updatedAt: now,
    ...INITIAL_SRS,
    nextReviewDate: input.nextReviewDate ?? input.dateTag,
  };
}

/**
 * 新增单词。
 * 同一天（dateTag 相同）录入同一个词时，不重复建条目，而是合并自定义标签。
 */
export async function addWord(input: NewWordInput): Promise<Word> {
  const word = normalizeWord(input.word);
  const existing = await db.words
    .where('[word+dateTag]')
    .equals([word, input.dateTag])
    .first();

  if (existing?.id != null) {
    const tags = mergeTags(existing.tags, input.tags ?? []);
    await db.words.update(existing.id, { tags, updatedAt: Date.now() });
    return { ...existing, tags };
  }

  const entity = buildWord(input);
  const id = await db.words.add(entity);
  return { ...entity, id };
}

/** 批量导入（自动去重、合并标签） */
export async function bulkAddWords(inputs: NewWordInput[]): Promise<number> {
  let count = 0;
  await db.transaction('rw', db.words, async () => {
    for (const input of inputs) {
      if (!normalizeWord(input.word)) continue;
      await addWord(input);
      count += 1;
    }
  });
  return count;
}

/** 复习触发器：查询 nextReviewDate <= today 的单词（到期越久、易错越多越靠前） */
export async function getDueWords(today: string = toDateKey(), limit?: number): Promise<Word[]> {
  const rows = await db.words.where('nextReviewDate').belowOrEqual(today).toArray();
  const sorted = rows.sort(
    (a, b) =>
      a.nextReviewDate.localeCompare(b.nextReviewDate) ||
      b.lapses - a.lapses ||
      (a.id ?? 0) - (b.id ?? 0),
  );
  return typeof limit === 'number' ? sorted.slice(0, limit) : sorted;
}

/** 待复习数量（徽章用） */
export async function countDue(today: string = toDateKey()): Promise<number> {
  return db.words.where('nextReviewDate').belowOrEqual(today).count();
}

/* ------------------------------------------------------------------ */
/*                     复习会话队列（Session Queue）                    */
/* ------------------------------------------------------------------ */

/** 到期优先：越久没复习、易错越多、录入越早的排在前面 */
function sortForReview(rows: Word[]): Word[] {
  return rows.sort(
    (a, b) =>
      a.nextReviewDate.localeCompare(b.nextReviewDate) ||
      b.lapses - a.lapses ||
      (a.id ?? 0) - (b.id ?? 0),
  );
}

/** 命中选择条件：日期词本任一命中 + 自定义词本任一命中 */
function matchTags(row: Word, dateTags: string[], tags: string[]): boolean {
  if (dateTags.length > 0 && !dateTags.includes(row.dateTag)) return false;
  if (tags.length > 0) {
    const owned = new Set(row.tags.map((t) => t.toLowerCase()));
    const hit = tags.some((t) => owned.has(t.toLowerCase()));
    if (!hit) return false;
  }
  return true;
}

/**
 * 构建一次复习会话的队列。
 *
 * 与 getDueWords 的区别：这里支持多日期词本 / 多自定义词本 / 显式 id 三种来源，
 * 并且返回的是**当次会话的完整快照**（调用方拿到后只按指针步进，不再重查）。
 */
export async function buildQueue(filter: ReviewFilter, today: string = toDateKey()): Promise<Word[]> {
  const { scope, wordIds, dueOnly, limit } = filter;

  if (scope === 'selection') {
    // 显式勾选：保持用户勾选的顺序，且不受日期/完全 matchTags 之外的条件限制
    const rows = await db.words.bulkGet(wordIds);
    const kept = rows.filter((w): w is Word => Boolean(w));
    const order = new Map(wordIds.map((id, i) => [id, i]));
    kept.sort((a, b) => (order.get(a.id ?? 0) ?? 0) - (order.get(b.id ?? 0) ?? 0));
    return typeof limit === 'number' ? kept.slice(0, limit) : kept;
  }

  const base =
    scope === 'due' || dueOnly
      ? await db.words.where('nextReviewDate').belowOrEqual(today).toArray()
      : await db.words.toArray();

  const rows = base.filter((w) => matchTags(w, filter.dateTags, filter.tags));
  const sorted = scope === 'due' ? sortForReview(rows) : rows.sort((a, b) => b.updatedAt - a.updatedAt);
  return typeof limit === 'number' ? sorted.slice(0, limit) : sorted;
}

/** 会话可复习总数（不含 limit 截断），用于面板提示 */
export async function countQueue(filter: ReviewFilter, today: string = toDateKey()): Promise<number> {
  if (filter.scope === 'selection') return filter.wordIds.length;
  const queue = await buildQueue({ ...filter, limit: undefined }, today);
  return queue.length;
}

/** 按 id 取单词（批量复习用，保持传入顺序） */
export async function getWordsByIds(ids: number[]): Promise<Word[]> {
  const rows = await db.words.bulkGet(ids);
  return rows.filter((w): w is Word => Boolean(w));
}

export async function countAll(): Promise<number> {
  return db.words.count();
}

export interface ListWordsOptions {
  /** 单个日期词本（兼容旧调用） */
  dateTag?: string;
  /** 多个日期词本：任一命中即可，**联合浏览/复习**场景使用 */
  dateTags?: string[];
  /** 单个自定义词本（兼容旧调用） */
  tag?: string;
  /** 多个自定义词本：任一命中即可 */
  tags?: string[];
  keyword?: string;
  limit?: number;
  offset?: number;
}

/** 列表查询：支持日期词本 / 自定义词本 / 关键词三种筛选，词本均支持多选 */
export async function listWords(options: ListWordsOptions = {}): Promise<Word[]> {
  const { dateTag, dateTags, tag, tags, keyword, limit = 100, offset = 0 } = options;
  const multiDate = dateTags && dateTags.length > 0;
  const multiTag = tags && tags.length > 0;

  let rows: Word[];
  if (multiDate || multiTag) {
    rows = await db.words.toArray();
    rows = rows.filter((w) => matchTags(w, multiDate ? (dateTags as string[]) : [], multiTag ? (tags as string[]) : []));
  } else if (dateTag) {
    rows = await db.words.where('dateTag').equals(dateTag).toArray();
  } else if (tag) {
    rows = await db.words.where('tags').equals(tag).toArray();
  } else if (keyword) {
    const k = normalizeWord(keyword);
    rows = await db.words.where('word').startsWithIgnoreCase(k).toArray();
  } else {
    rows = await db.words.orderBy('updatedAt').reverse().toArray();
  }

  return rows.sort((a, b) => b.updatedAt - a.updatedAt).slice(offset, offset + limit);
}

/** 全部自定义词本标签 */
export async function listAllTags(): Promise<string[]> {
  const set = new Set<string>();
  await db.words.each((w) => {
    for (const t of w.tags) set.add(t);
  });
  return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

/** 全部日期词本标签（倒序） */
export async function listAllDateTags(): Promise<string[]> {
  const set = new Set<string>();
  await db.words.each((w) => set.add(w.dateTag));
  return [...set].sort().reverse();
}

export async function getWord(id: number): Promise<Word | undefined> {
  return db.words.get(id);
}

export async function updateWord(id: number, patch: Partial<Word>): Promise<void> {
  await db.words.update(id, { ...patch, updatedAt: Date.now() });
}

export async function removeWord(id: number): Promise<void> {
  await db.transaction('rw', db.words, db.reviewLogs, async () => {
    await db.words.delete(id);
    await db.reviewLogs.where('wordId').equals(id).delete();
  });
}

/** 批量删除（词库多选后用） */
export async function bulkRemoveWords(ids: number[]): Promise<number> {
  if (ids.length === 0) return 0;
  await db.transaction('rw', db.words, db.reviewLogs, async () => {
    await db.words.bulkDelete(ids);
    await db.reviewLogs.where('wordId').anyOf(ids).delete();
  });
  return ids.length;
}

export async function addReviewLog(log: ReviewLog): Promise<number> {
  return db.reviewLogs.add(log);
}

export async function listReviewLogs(wordId?: number, limit = 50): Promise<ReviewLog[]> {
  const rows =
    wordId == null
      ? await db.reviewLogs.orderBy('reviewedAt').reverse().limit(limit).toArray()
      : await db.reviewLogs.where('wordId').equals(wordId).reverse().sortBy('reviewedAt');
  return rows.slice(0, limit);
}

/** 易错词排行 */
export async function listTopLapses(limit = 20): Promise<Word[]> {
  const rows = await db.words.where('lapses').above(0).toArray();
  return rows.sort((a, b) => b.lapses - a.lapses).slice(0, limit);
}

/* ------------------------------------------------------------------ */
/*          事务化写操作（供 core 层调用，避免业务层直接 import db）      */
/* ------------------------------------------------------------------ */

/**
 * 复习事务：更新单词的 SM-2 状态 + 写一条复习流水，保证原子性。
 * core/ReviewService 通过这里落库，不直接触碰 IndexedDB。
 */
export async function applyReview(
  id: number,
  patch: Partial<Word>,
  log: ReviewLog,
): Promise<void> {
  await db.transaction('rw', db.words, db.reviewLogs, async () => {
    await updateWord(id, patch);
    await addReviewLog(log);
  });
}

/** 复习流水总数（数据面板概览） */
export async function countReviewLogs(): Promise<number> {
  return db.reviewLogs.count();
}

/** 全量单词（备份导出） */
export async function getAllWords(): Promise<Word[]> {
  return db.words.toArray();
}

/** 全量复习流水（备份导出） */
export async function getAllReviewLogs(): Promise<ReviewLog[]> {
  return db.reviewLogs.toArray();
}

/** 批量写入复习流水（备份恢复，主键交给新库自增分配） */
export async function bulkAddReviewLogs(logs: ReviewLog[]): Promise<number> {
  if (logs.length === 0) return 0;
  await db.reviewLogs.bulkAdd(logs);
  return logs.length;
}

/** 清空全部单词与复习流水（危险操作，数据面板使用） */
export async function clearAll(): Promise<void> {
  await db.transaction('rw', db.words, db.reviewLogs, async () => {
    await db.words.clear();
    await db.reviewLogs.clear();
  });
}
