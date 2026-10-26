import type { PendingWord, Word, WordMeaning, WordSource } from '../db/types';
import { addWord, getWord, listWords, updateWord } from '../db/wordRepo';
import { dictionaryService, type DictionaryEntry } from './DictionaryService';
import { lookupByAI } from './AIDictionaryService';
import type { LLMResult } from './LLMService';
import { toDateKey } from '../shared/date';
import { env } from '../shared/env';
import { getChrome } from '../shared/chrome';
import { STORAGE_KEY_PENDING_WORDS } from '../shared/constants';

/**
 * 录入业务编排层：把「查词补全 + 日期词本打标 + 落库」封装成一个动作。
 * UI 只调用 captureWord，不自己拼装实体、不自己决定默认值。
 */

export interface CaptureWordInput {
  /** 用户输入的单词或词组 */
  word: string;
  /** 推荐显示形式（词组首字母大写等），缺省时由词典/用户输入推导 */
  display?: string;
  /** 自定义词本标签 */
  tags?: string[];
  /** 日期词本，默认今天 */
  dateTag?: string;
  /** 用户手填释义（有则不再查词典） */
  meanings?: WordMeaning[];
  phonetic?: string;
  example?: string;
  /** 本地词典未命中时是否允许联网降级 */
  allowOnline?: boolean;
  /** 本地词典未命中时是否允许调用 LLM 兜底释义 */
  allowAI?: boolean;
  /** 显式指定来源（网页划词用 'web'） */
  source?: WordSource;
}

export interface CaptureWordResult {
  word: Word;
  /** 命中的词典条目（可能为空） */
  entry: DictionaryEntry | null;
  /**
   * 是否拿到了释义。
   * false 表示离线词典未命中，UI 必须提示「未找到释义，请手动补充」。
   */
  hasDefinition: boolean;
}

/** 录入一个单词/词组：自动补全释义、自动打上日期词本标签 */
export async function captureWord(input: CaptureWordInput): Promise<CaptureWordResult> {
  const dateTag = input.dateTag ?? toDateKey();
  const hasManualMeaning = (input.meanings?.length ?? 0) > 0;

  let entry = hasManualMeaning
    ? null
    : await dictionaryService.lookup(input.word, {
        allowOnline: input.allowOnline ?? env.enableOnlineDict,
      });
  let aiMeanings: WordMeaning[] | undefined;

  // 本地词典未命中且用户同意时，用 LLM 兜底（失败不影响录入本身）
  if (!hasManualMeaning && !entry && input.allowAI) {
    const ai = await lookupByAI(input.word);
    if (ai.ok) {
      entry = ai.data.entry;
      aiMeanings = ai.data.entry.meanings;
    }
  }

  const word = await addWord({
    word: input.word,
    display: input.display ?? entry?.display,
    phonetic: input.phonetic ?? entry?.phonetic,
    meanings: input.meanings ?? aiMeanings ?? entry?.meanings ?? [],
    example: input.example ?? entry?.example,
    dateTag,
    tags: input.tags ?? [],
    source: input.source ?? (entry ? (entry.source === 'ai' ? 'ai' : 'dictionary') : 'manual'),
    nextReviewDate: dateTag, // 新词当天即可进入复习队列
  });

  const hasDefinition = (entry?.meanings.length ?? 0) > 0;
  return { word, entry, hasDefinition };
}

/* ------------------------------------------------------------------ */
/*                     AI 兜底释义（覆盖 / 补齐并落库）                  */
/* ------------------------------------------------------------------ */

export interface DefineByAIOptions {
  /** 预览模式：给定词条（单词或词组），只返回 AI 释义，不写数据库 */
  term?: string;
  /** 落库模式：给定已有单词 id，AI 释义写回该词条 */
  wordId?: number;
  /** 已有释义时是否覆盖，默认 true（用于「重新获取」） */
  overwrite?: boolean;
}

export type DefineByAIResult = LLMResult<{ entry: DictionaryEntry; word?: Word }>;

/**
 * 调用 LLM 获取释义。
 *
 * 全部 failure 都以 LLMResult 返回（不会 throw），UI 直接拿 message 展示即可：
 *  - 没配 Key       → NO_API_KEY
 *  - 没授权域名     → NO_PERMISSION
 *  - 超时 / 网络    → TIMEOUT / NETWORK
 *  - 未按 JSON 返回 → PARSE
 */
export async function defineByAI(options: DefineByAIOptions): Promise<DefineByAIResult> {
  if (options.wordId != null) {
    const existing = await getWord(options.wordId);
    if (!existing) {
      return { ok: false, code: 'PARSE', message: '该单词不存在，可能已被删除' };
    }
    const result = await lookupByAI(existing.display || existing.word);
    if (!result.ok) return result;

    const patch: Partial<Word> = {
      meanings: result.data.entry.meanings,
      updatedAt: Date.now(),
      source: 'ai',
    };
    if (!existing.example) patch.example = result.data.entry.example;
    if (!existing.phonetic) patch.phonetic = result.data.entry.phonetic;
    await updateWord(existing.id as number, patch);

    const updated = await getWord(existing.id as number);
    return { ok: true, data: { entry: result.data.entry, word: updated } };
  }

  const term = options.term?.trim();
  if (!term) return { ok: false, code: 'PARSE', message: '请先输入单词或词组' };
  const result = await lookupByAI(term);
  return result.ok ? { ok: true, data: { entry: result.data.entry } } : result;
}

/** 判断一个词条是否需要人工 / AI 补充释义 */
export function lacksDefinition(word: Word): boolean {
  return word.meanings.length === 0;
}

/* ------------------------------------------------------------------ */
/*                     网页划词：待收录队列的落库                       */
/* ------------------------------------------------------------------ */

/**
 * 读取 Content Script 划词后暂存的队列。
 * 之所以走队列：MV3 Service Worker 中不使用 Dexie，由 Popup / Options 打开时统一归档。
 */
export function readPendingWords(): Promise<PendingWord[]> {
  const storage = getChrome()?.storage?.local;
  if (!storage) return Promise.resolve([]);
  return new Promise((resolve) => {
    storage.get(STORAGE_KEY_PENDING_WORDS, (items: Record<string, unknown>) => {
      const list = items?.[STORAGE_KEY_PENDING_WORDS];
      resolve(Array.isArray(list) ? (list as PendingWord[]) : []);
    });
  });
}

export async function clearPendingWords(rest: PendingWord[] = []): Promise<void> {
  const storage = getChrome()?.storage?.local;
  if (!storage) return;
  await storage.set({ [STORAGE_KEY_PENDING_WORDS]: rest });
}

export interface FlushResult {
  /** 队列中的待收录数量 */
  pending: number;
  /** 实际入库数量 */
  imported: number;
  /** 入库失败的单词 */
  failed: string[];
}

/**
 * 把队列中的单词落库（带默认标签，便于回溯来源）。
 * 失败的条目保留在队列中，下次打开插件时重试。
 */
export async function flushPendingWords(options: { tags?: string[] } = {}): Promise<FlushResult> {
  const pending = await readPendingWords();
  if (pending.length === 0) return { pending: 0, imported: 0, failed: [] };

  const dateTag = toDateKey();
  const failed: string[] = [];
  let imported = 0;

  for (const item of pending) {
    try {
      await captureWord({
        word: item.word,
        tags: options.tags ?? ['网页划词'],
        dateTag,
        allowOnline: false,
        source: 'web',
      });
      imported += 1;
    } catch (error) {
      failed.push(item.word);
      console.warn('[WordBuddy] 收录划词失败：', item.word, error);
    }
  }

  const rest = pending.filter((item) => failed.includes(item.word));
  await clearPendingWords(rest);
  return { pending: pending.length, imported, failed };
}

/** 只查词典、不落库，用于 popup 的录入预览 */
export function previewWord(
  word: string,
  allowOnline: boolean = env.enableOnlineDict,
): Promise<DictionaryEntry | null> {
  return dictionaryService.lookup(word, { allowOnline });
}

/** 最近录入的单词（popup 展示用） */
export async function listRecentWords(limit = 5): Promise<Word[]> {
  return listWords({ limit });
}
