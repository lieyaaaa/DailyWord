import type { WordMeaning } from '../db/types';
import { normalizeWord } from '../shared/text';
import { parseCsvTable, pickColumn } from '../shared/csv';
import { env } from '../shared/env';

/**
 * 词典服务：离线优先，在线降级，最终可由 LLM 兜底（见 core/AIDictionaryService.ts）。
 *
 * 数据源优先级（惰性加载，首次查词时才读取；先出现的源优先级更高）：
 *   1. data/ai-terms.json    AI / 编程术语表（scripts/gen-ai-dict.py 生成，**支持词组**）
 *      放在第一位是有意的：RAG / token / agent 这类词在技术语境下有专属含义，
 *      不能被通用词典的「rag=抹布」抢先命中。
 *   2. data/ecdict-full.csv  用户放入的全量 ECDict 精简版（scripts/build-dict.py 生成）
 *   3. data/ecdict-mini.csv  仓库内置精简词典（约 400 条高频词，开箱即用）
 *   4. 在线字典 API          需要 optional_host_permissions 授权，默认关闭
 *
 * 词组支持：词条 key 由 normalizeWord 归一化后是「小写 + 单词间单个空格」，
 * 因此 "Model Context Protocol"、"model  context protocol" 会命中同一条记录。
 * 查词时除原词外还会尝试还原词形（复数 / 过去式 / 进行时），词组只对**最后一个单词**做还原，
 * 避免把 "large language models" 拆坏。
 */

export type DictionarySource = 'local' | 'online' | 'manual' | 'ai';

export interface DictionaryEntry {
  /** 归一化词条（小写） */
  word: string;
  /** 推荐显示形式（词组首字母大写等），缺省时用 word */
  display?: string;
  phonetic?: string;
  meanings: WordMeaning[];
  example?: string;
  source: DictionarySource;
  /** 命中数据的来源文件，便于排查 */
  origin?: string;
  /** 是否为词组（含空格） */
  phrase?: boolean;
}

export interface DictionaryOptions {
  /** 是否允许在线降级，默认跟随配置 VITE_ENABLE_ONLINE_DICT */
  allowOnline?: boolean;
  /** 在线请求超时（毫秒） */
  timeoutMs?: number;
  /** 在线词典 API 模板，{word} 占位 */
  endpoint?: string;
}

export interface DictionaryStats {
  loaded: boolean;
  /** 已装载词条数 */
  size: number;
  /** 实际成功加载的数据源文件 */
  sources: string[];
}

/** CSV 数据源（ECDict 兼容，按优先级排序） */
const LOCAL_CSV_SOURCES = ['data/ecdict-full.csv', 'data/ecdict-mini.csv'];
/** JSON 数据源（支持词组），优先级最高 */
const LOCAL_JSON_SOURCES = ['data/ai-terms.json'];
/** 完整加载顺序：JSON 术语表优先于通用词典 */
const LOCAL_ALL_SOURCES = [...LOCAL_JSON_SOURCES, ...LOCAL_CSV_SOURCES];

/** 单份词典文件体积硬上限（字节），超过则跳过并提示如何裁剪 */
const MAX_DICT_BYTES = 32 * 1024 * 1024;
/**
 * 单份词典条目数量上限。
 * 不是为了省事，而是浏览器扩展里 dist 会被完整打进包、运行时还要全部驻留内存，
 * 几十万条以上会明显拖慢首次查词。超过上限时只保留**文件靠前**的部分
 * （scripts/build-dict.py 输出的行是按词频从高到低排的，所以截断即保留高频词），
 * 同时打印一条明确的操作指引。
 */
const MAX_DICT_ENTRIES = 120000;

type LocalDictFile = Record<
  string,
  Omit<DictionaryEntry, 'source' | 'word' | 'origin' | 'phrase'>
>;

/** 解析本地词典资源地址：插件环境用 runtime.getURL，dev 环境用站点根路径 */
function resolveAssetUrl(path: string): string {
  const runtime = (globalThis as { chrome?: typeof chrome }).chrome?.runtime;
  if (runtime?.getURL) return runtime.getURL(path);
  return `/${path}`;
}

/** 估算 UTF-8 字节数（string.length 是 UTF-16 code unit，中文会低估） */
function byteSize(text: string): number {
  if (typeof Blob === 'function') return new Blob([text]).size;
  return text.length * 2;
}

function withTimeout(timeoutMs: number): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), timeoutMs);
  return controller.signal;
}

/** pos 字段兼容 ECDict 的 "n:50/v:50" 写法，取第一个词性 */
function normalizePartOfSpeech(pos: string): string {
  if (!pos) return '';
  const first = pos.split('/')[0] ?? '';
  const cleaned = first.split(':')[0] ?? '';
  return cleaned.trim();
}

/** 词组判定：含空格即视为词组 */
export function isPhrase(key: string): boolean {
  return key.includes(' ');
}

/** 单个单词的形态还原（复数 / 过去式 / 进行时） */
function addWordForms(out: Set<string>, w: string): void {
  if (w.endsWith('ies')) out.add(`${w.slice(0, -3)}y`);
  if (w.endsWith('es')) out.add(w.slice(0, -2));
  if (w.endsWith('s') && !w.endsWith('ss')) out.add(w.slice(0, -1));
  if (w.endsWith('ing')) {
    out.add(w.slice(0, -3));
    out.add(`${w.slice(0, -3)}e`);
  }
  if (w.endsWith('ed')) {
    out.add(w.slice(0, -2));
    out.add(w.slice(0, -1));
    out.add(`${w.slice(0, -2)}e`);
  }
}

/**
 * 生成查词候选键。
 *  - 单词：原词 + 常见词形还原；
 *  - 词组：原词组 + 仅对最后一个单词做还原 + 全词组整体还原（极少数情况）。
 */
export function candidateKeys(key: string): string[] {
  const out = new Set<string>([key]);
  addWordForms(out, key);

  if (key.includes(' ')) {
    const parts = key.split(' ');
    const last = parts[parts.length - 1] ?? '';
    const forms = new Set<string>();
    addWordForms(forms, last);
    for (const form of forms) {
      if (form && form !== last) out.add([...parts.slice(0, -1), form].join(' '));
    }
  }
  return [...out];
}

export class DictionaryService {
  private readonly endpoint: string;
  private readonly timeoutMs: number;
  private localDict: LocalDictFile | null = null;
  private localLoading: Promise<LocalDictFile> | null = null;
  private loadedSources: string[] = [];
  private readonly cache = new Map<string, DictionaryEntry | null>();

  constructor(options: DictionaryOptions = {}) {
    this.endpoint = options.endpoint ?? env.dictEndpoint;
    this.timeoutMs = options.timeoutMs ?? env.dictTimeoutMs;
  }

  /** 加载本地词典（幂等）。先出现的源优先，后续源只补充缺失词条。 */
  private async loadLocal(): Promise<LocalDictFile> {
    if (this.localDict) return this.localDict;
    if (!this.localLoading) {
      this.localLoading = (async () => {
        const dict: LocalDictFile = {};
        for (const source of LOCAL_ALL_SOURCES) {
          const added = source.endsWith('.json')
            ? await this.loadJsonSource(source, dict)
            : await this.loadCsvSource(source, dict);
          if (added > 0) this.loadedSources.push(source);
        }
        this.localDict = dict;
        return dict;
      })();
    }
    return this.localLoading;
  }

  private async readSourceText(source: string): Promise<string | null> {
    try {
      const res = await fetch(resolveAssetUrl(source));
      if (!res.ok) return null;
      const text = await res.text();
      if (byteSize(text) > MAX_DICT_BYTES) {
        console.warn(
          `[WordBuddy] 词典 ${source} 体积过大（${(byteSize(text) / 1024 / 1024).toFixed(1)}MB > ` +
            `${MAX_DICT_BYTES / 1024 / 1024}MB），已跳过。\n` +
            '请裁剪后再构建：python scripts/build-dict.py --input dict/ecdict.csv --topn 20000',
        );
        return null;
      }
      return text.replace(/^\uFEFF/, ''); // 去掉 UTF-8 BOM
    } catch (error) {
      console.warn(`[WordBuddy] 读取词典失败：${source}`, error);
      return null;
    }
  }

  /** CSV（ECDict 兼容）：按表头名取列，因此精简版与全量版共用一套代码 */
  private async loadCsvSource(source: string, dict: LocalDictFile): Promise<number> {
    const text = await this.readSourceText(source);
    if (!text) return 0;
    try {
      const { header, rows } = parseCsvTable(text);
      if (header.length === 0) return 0;
      if (rows.length > MAX_DICT_ENTRIES) {
        console.warn(
          `[WordBuddy] 词典 ${source} 有 ${rows.length} 条，超过 ${MAX_DICT_ENTRIES} 条上限，` +
            '只会保留文件中靠前的高频词。请裁剪：\n' +
            '  python scripts/build-dict.py --input dict/ecdict.csv --topn 20000',
        );
      }
      let added = 0;
      for (const row of rows) {
        if (added >= MAX_DICT_ENTRIES) break;
        const word = normalizeWord(pickColumn(row, header, 'word'));
        const translation = pickColumn(row, header, 'translation');
        if (!word || !translation || translation.toLowerCase() === 'null') continue;
        if (dict[word]) continue;
        dict[word] = {
          phonetic: pickColumn(row, header, 'phonetic') || undefined,
          meanings: [
            { partOfSpeech: normalizePartOfSpeech(pickColumn(row, header, 'pos')), definition: translation },
          ],
          example: pickColumn(row, header, 'example') || undefined,
        };
        added += 1;
      }
      return added;
    } catch (error) {
      console.warn(`[WordBuddy] 解析 CSV 词典失败：${source}`, error);
      return 0;
    }
  }

  /**
   * JSON 词典（支持词组）。两种写法都认：
   *   A. {"meta": {...}, "entries": [{word, display, phonetic, pos, translation, tags, example}, ...]}
   *   B. {"word": {"phonetic": "...", "meanings": [{partOfSpeech, definition}]}, ...}
   */
  private async loadJsonSource(source: string, dict: LocalDictFile): Promise<number> {
    const text = await this.readSourceText(source);
    if (!text) return 0;
    try {
      const payload = JSON.parse(text) as unknown;
      let added = 0;

      if (Array.isArray((payload as { entries?: unknown }).entries)) {
        const entries = (payload as { entries: JsonEntry[] }).entries;
        for (const raw of entries) {
          const key = normalizeWord(String(raw.word ?? ''));
          const definition = String(raw.translation ?? raw.definition ?? '').trim();
          if (!key || !definition) continue;
          if (dict[key]) continue;
          dict[key] = {
            display: raw.display ? String(raw.display) : undefined,
            phonetic: raw.phonetic ? String(raw.phonetic) : undefined,
            meanings: [{ partOfSpeech: String(raw.pos ?? ''), definition }],
            example: raw.example ? String(raw.example) : undefined,
          };
          added += 1;
        }
        return added;
      }

      // 写法 B：对象字典
      for (const [key, raw] of Object.entries(payload as Record<string, JsonEntry>)) {
        const normalized = normalizeWord(key);
        if (!normalized || typeof raw !== 'object' || raw === null) continue;
        if (dict[normalized]) continue;
        const meanings = Array.isArray(raw.meanings)
          ? raw.meanings.map((m) => ({ partOfSpeech: String(m?.partOfSpeech ?? ''), definition: String(m?.definition ?? '') }))
          : [{ partOfSpeech: String(raw.pos ?? ''), definition: String(raw.translation ?? '') }];
        if (meanings.every((m) => !m.definition)) continue;
        dict[normalized] = {
          phonetic: raw.phonetic ? String(raw.phonetic) : undefined,
          meanings,
          example: raw.example ? String(raw.example) : undefined,
        };
        added += 1;
      }
      return added;
    } catch (error) {
      console.warn(`[WordBuddy] 解析 JSON 词典失败：${source}`, error);
      return 0;
    }
  }

  /** 离线查词：依次尝试原词与词形还原形式，单词与词组均适用 */
  async lookupLocal(word: string): Promise<DictionaryEntry | null> {
    const key = normalizeWord(word);
    if (!key) return null;
    const dict = await this.loadLocal();

    for (const candidate of candidateKeys(key)) {
      const hit = dict[candidate];
      if (hit) {
        return {
          word: key,
          display: hit.display ?? (isPhrase(key) ? toTitleCase(key) : undefined),
          phonetic: hit.phonetic,
          meanings: hit.meanings,
          example: hit.example,
          source: 'local',
          origin: this.loadedSources.join(', ') || 'local',
          phrase: isPhrase(key),
        };
      }
    }
    return null;
  }

  /** 在线降级查词；任何异常都静默返回 null，保证离线可用 */
  async lookupOnline(word: string): Promise<DictionaryEntry | null> {
    const key = normalizeWord(word);
    if (!key) return null;
    try {
      const url = this.endpoint.replace('{word}', encodeURIComponent(key));
      const res = await fetch(url, { signal: withTimeout(this.timeoutMs) });
      if (!res.ok) return null;
      const payload = (await res.json()) as Array<{
        word?: string;
        phonetic?: string;
        meanings?: Array<{
          partOfSpeech?: string;
          definitions?: Array<{ definition?: string; example?: string }>;
        }>;
      }>;
      const first = payload[0];
      if (!first) return null;
      const meanings: WordMeaning[] = (first.meanings ?? []).slice(0, 3).map((m) => ({
        partOfSpeech: m.partOfSpeech ?? '',
        definition: m.definitions?.[0]?.definition ?? '',
      }));
      const example = first.meanings?.[0]?.definitions?.[0]?.example;
      return {
        word: normalizeWord(first.word ?? key),
        phonetic: first.phonetic,
        meanings: meanings.filter((m) => m.definition),
        example,
        source: 'online',
      };
    } catch {
      return null;
    }
  }

  /**
   * 统一入口：本地命中直接返回，未命中且允许在线时走 API。
   * 结果写入内存缓存（未命中也缓存 null，避免重复无效请求）。
   */
  async lookup(word: string, options: DictionaryOptions = {}): Promise<DictionaryEntry | null> {
    const key = normalizeWord(word);
    if (!key) return null;
    if (this.cache.has(key)) return this.cache.get(key) ?? null;

    const local = await this.lookupLocal(key);
    if (local) {
      this.cache.set(key, local);
      return local;
    }

    if (options.allowOnline ?? env.enableOnlineDict) {
      const online = await this.lookupOnline(key);
      this.cache.set(key, online);
      return online;
    }

    this.cache.set(key, null);
    return null;
  }

  /** 拼写体检用的已知词表（含词组） */
  async getKnownWords(): Promise<Set<string>> {
    const dict = await this.loadLocal();
    return new Set(Object.keys(dict));
  }

  /** 词典装载情况，供设置页展示 */
  getStats(): DictionaryStats {
    return {
      loaded: this.localDict !== null,
      size: this.localDict ? Object.keys(this.localDict).length : 0,
      sources: [...this.loadedSources],
    };
  }

  /** 清空内存缓存（更换词典文件后调用） */
  reset(): void {
    this.localDict = null;
    this.localLoading = null;
    this.loadedSources = [];
    this.cache.clear();
  }
}

/** JSON 词典条目的宽松形状 */
interface JsonEntry {
  word?: string;
  display?: string;
  phonetic?: string;
  pos?: string;
  translation?: string;
  definition?: string;
  example?: string;
  meanings?: Array<{ partOfSpeech?: string; definition?: string }>;
}

/** 词组显示形式：首字母大写（"model context protocol" → "Model Context Protocol"） */
export function toTitleCase(key: string): string {
  return key
    .split(' ')
    .map((part) => (part.length <= 3 ? part : part.charAt(0).toUpperCase() + part.slice(1)))
    .join(' ');
}

export const dictionaryService = new DictionaryService();
