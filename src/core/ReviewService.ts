import type { ReviewLog, ReviewQuality, Word } from '../db/types';
import { applyReview, getDueWords, getWord } from '../db/wordRepo';
import { schedule, type SM2Schedule } from './SM2Engine';
import { validateSentence, type SentenceValidationResult } from './Validator';
import { dictionaryService } from './DictionaryService';
import { toDateKey } from '../shared/date';

/**
 * 复习业务编排层：把 SM-2 引擎、造句校验器、数据访问层串起来。
 * React 组件只允许调用这里，禁止直接写 IndexedDB 或直接调用 SM2Engine。
 */

export interface ReviewResult {
  word: Word;
  schedule: SM2Schedule;
  log: ReviewLog;
}

export interface SentenceReviewResult extends ReviewResult {
  validation: SentenceValidationResult;
}

export interface SentenceReviewOptions {
  /** 校验失败时使用的评分（默认 2，即记为一次遗忘） */
  failQuality?: ReviewQuality;
  /** 校验通过时的评分上限（默认 5） */
  maxQuality?: ReviewQuality;
  /** 是否把拼写体检用到的已知词表传给校验器 */
  useDictionaryWords?: boolean;
}

/**
 * 由造句质量分换算 SM-2 评分：60 -> 3，75 -> 4，90+ -> 5。
 *
 * @deprecated 仅被已废弃的 reviewBySentence（本地规则兜底）使用。
 * 人机协同路径的官方折算在 LLMService.scoreToQuality（阈值 60/75/88），
 * 两处阈值（90 vs 88）不一致，若统一请以 LLMService 版本为准。
 */
export function scoreToQuality(score: number, maxQuality: ReviewQuality = 5): ReviewQuality {
  if (score >= 90) return Math.min(5, maxQuality) as ReviewQuality;
  if (score >= 75) return Math.min(4, maxQuality) as ReviewQuality;
  if (score >= 60) return Math.min(3, maxQuality) as ReviewQuality;
  return 2;
}

/** 回忆式复习：用户直接给自己打分 0~5 */
export async function reviewByRecall(
  wordId: number,
  quality: number,
  elapsedMs?: number,
): Promise<ReviewResult> {
  const word = await getWord(wordId);
  if (!word?.id) throw new Error(`单词不存在：${wordId}`);

  const next = schedule(
    { repetitions: word.repetitions, interval: word.interval, easeFactor: word.easeFactor },
    quality,
    { today: toDateKey() },
  );

  const log: ReviewLog = {
    wordId: word.id,
    reviewedAt: Date.now(),
    quality: next.lapsed ? (Math.min(quality, 2) as ReviewQuality) : (quality as ReviewQuality),
    mode: 'recall',
    prevInterval: word.interval,
    nextInterval: next.interval,
    prevEaseFactor: word.easeFactor,
    nextEaseFactor: next.easeFactor,
    nextReviewDate: next.nextReviewDate,
    elapsedMs,
  };

  await commitReview(word, next, log);
  return { word: { ...word, ...next, lapses: word.lapses + next.lapseDelta }, schedule: next, log };
}

/**
 * 造句式复习：先跑 Validator，再把结果折算成 SM-2 评分。
 *
 * @deprecated V2 起造句是否合格改由 LLM 评分决定（reviewByTranslation +
 * SentenceCoachService）。本函数保留为纯离线兜底，不要在新增流程中调用。
 */
export async function reviewBySentence(
  wordId: number,
  sentence: string,
  options: SentenceReviewOptions = {},
): Promise<SentenceReviewResult> {
  const word = await getWord(wordId);
  if (!word?.id) throw new Error(`单词不存在：${wordId}`);

  const knownWords = options.useDictionaryWords
    ? await dictionaryService.getKnownWords()
    : undefined;

  const validation = validateSentence(
    { sentence, target: word.word, example: word.example, knownWords },
  );

  const failQuality = options.failQuality ?? 2;
  const maxQuality = options.maxQuality ?? 5;
  const quality = validation.passed
    ? scoreToQuality(validation.score, maxQuality)
    : failQuality;

  const next = schedule(
    { repetitions: word.repetitions, interval: word.interval, easeFactor: word.easeFactor },
    quality,
    { today: toDateKey() },
  );

  const log: ReviewLog = {
    wordId: word.id,
    reviewedAt: Date.now(),
    quality,
    mode: 'sentence',
    prevInterval: word.interval,
    nextInterval: next.interval,
    prevEaseFactor: word.easeFactor,
    nextEaseFactor: next.easeFactor,
    nextReviewDate: next.nextReviewDate,
    sentence,
    sentencePassed: validation.passed,
  };

  await commitReview(word, next, log, validation.passed);
  return {
    word: {
      ...word,
      ...next,
      lapses: word.lapses + next.lapseDelta,
      sentencePassCount: word.sentencePassCount + (validation.passed ? 1 : 0),
    },
    schedule: next,
    log,
    validation,
  };
}

/**
 * 人机协同翻译复习：LLM 出题 -> 用户翻译 -> LLM 评分（见 SentenceCoachService / LLMService）。
 * 评分到 SM-2 的折算由 LLMService.scoreToQuality 完成，这里只负责按给定评分调度与落库。
 */
export interface TranslationReviewInput {
  /** LLM 生成的英文句子 */
  sentence: string;
  /** 用户提交的中文翻译 */
  translation: string;
  /** LLM 评分 0~100 */
  score: number;
  /** 是否达到掌握分数线 */
  passed: boolean;
  /** 折算后的 SM-2 评分 0~5 */
  quality: ReviewQuality;
  /** LLM 点评 */
  comment?: string;
}

export async function reviewByTranslation(
  wordId: number,
  input: TranslationReviewInput,
): Promise<ReviewResult> {
  const word = await getWord(wordId);
  if (!word?.id) throw new Error(`单词不存在：${wordId}`);

  const next = schedule(
    { repetitions: word.repetitions, interval: word.interval, easeFactor: word.easeFactor },
    input.quality,
    { today: toDateKey() },
  );

  const log: ReviewLog = {
    wordId: word.id,
    reviewedAt: Date.now(),
    quality: input.quality,
    mode: 'translation',
    prevInterval: word.interval,
    nextInterval: next.interval,
    prevEaseFactor: word.easeFactor,
    nextEaseFactor: next.easeFactor,
    nextReviewDate: next.nextReviewDate,
    sentence: input.translation,
    sentencePassed: input.passed,
    llmScore: input.score,
    llmComment: input.comment,
  };

  await commitReview(word, next, log);
  return { word: { ...word, ...next, lapses: word.lapses + next.lapseDelta }, schedule: next, log };
}

/** 事务化落库：更新单词的 SM-2 状态 + 写一条复习流水（事务下沉到 wordRepo.applyReview） */
async function commitReview(
  word: Word,
  next: SM2Schedule,
  log: ReviewLog,
  sentencePassed?: boolean,
): Promise<void> {
  const id = word.id;
  if (id == null) throw new Error('单词缺少主键，无法落库');

  await applyReview(
    id,
    {
      repetitions: next.repetitions,
      interval: next.interval,
      easeFactor: next.easeFactor,
      lapses: word.lapses + next.lapseDelta,
      nextReviewDate: next.nextReviewDate,
      lastReviewedAt: log.reviewedAt,
      sentencePassCount: word.sentencePassCount + (sentencePassed ? 1 : 0),
    },
    log,
  );
}

/** 复习触发器：取今天的待复习列表 */
export async function getTodayReviewQueue(limit?: number): Promise<Word[]> {
  return getDueWords(toDateKey(), limit);
}
