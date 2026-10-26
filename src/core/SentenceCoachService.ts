import type { ReviewQuality, Word } from '../db/types';
import { reviewByTranslation } from './ReviewService';
import {
  gradeTranslation,
  generateSentence,
  loadLLMSettings,
  type LLMResult,
  type LLMSettings,
} from './LLMService';

/**
 * 造句复习编排层（人机协同）：
 *
 *   draftPracticeSentence —— 调用 LLM 为目标单词生成英文例句
 *   submitTranslation     —— 把用户中文翻译交给 LLM 打分，并把结果折算进 SM-2
 *
 * UI 只调用这两个方法，不直接碰 LLMService 与 ReviewService。
 */

export interface CoachDraft {
  sentence: string;
  /** LLM 给出的参考译文（界面可在作答前隐藏） */
  referenceTranslation?: string;
  model?: string;
  /** false 表示 LLM 不可用，退化为词库自带例句 */
  fromLLM: boolean;
  /** LLM 不可用时的原因 */
  warning?: string;
}

export interface CoachGrade {
  score: number;
  passed: boolean;
  quality: ReviewQuality;
  comment: string;
  suggestion?: string;
  /** 本次形成的下一次复习间隔（天） */
  nextInterval: number;
  nextReviewDate: string;
  lapses: number;
}

function flattenMeanings(word: Word): string {
  return word.meanings.map((m) => `${m.partOfSpeech} ${m.definition}`.trim()).join('；');
}

/** 生成一个练习例句；LLM 不可用时退回词库例句并给出提示 */
export async function draftPracticeSentence(word: Word): Promise<LLMResult<CoachDraft>> {
  const settings: LLMSettings = await loadLLMSettings();
  const result = await generateSentence(word.word, { meanings: flattenMeanings(word), settings });

  if (result.ok) {
    return {
      ok: true,
      data: {
        sentence: result.data.sentence,
        referenceTranslation: result.data.referenceTranslation,
        model: result.data.model,
        fromLLM: true,
      },
    };
  }

  // 降级：用词库自带例句继续练习（若能命中）
  const fallbackSentence = word.example?.trim();
  if (fallbackSentence) {
    return {
      ok: true,
      data: {
        sentence: fallbackSentence,
        fromLLM: false,
        warning: `LLM 不可用（${result.message}），已改用词库自带例句；提交翻译仍需 LLM 评分。`,
      },
    };
  }

  return result;
}

/** 提交中文翻译 -> LLM 打分 -> 计入 SM-2 */
export async function submitTranslation(
  word: Word,
  draft: CoachDraft,
  translation: string,
): Promise<LLMResult<CoachGrade>> {
  if (word.id == null) {
    return { ok: false, code: 'BAD_RESPONSE', message: '单词缺少主键，无法记录本次复习' };
  }
  const settings = await loadLLMSettings();
  const trimmed = translation.trim();
  if (!trimmed) {
    return { ok: false, code: 'PARSE', message: '请先输入你的中文翻译' };
  }

  const graded = await gradeTranslation({
    word: word.word,
    sentence: draft.sentence,
    translation: trimmed,
    settings,
  });
  if (!graded.ok) return graded;

  try {
    const reviewed = await reviewByTranslation(word.id, {
      sentence: draft.sentence,
      translation: trimmed,
      score: graded.data.score,
      passed: graded.data.passed,
      quality: graded.data.quality,
      comment: graded.data.comment,
    });

    return {
      ok: true,
      data: {
        score: graded.data.score,
        passed: graded.data.passed,
        quality: graded.data.quality,
        comment: graded.data.comment,
        suggestion: graded.data.suggestion,
        nextInterval: reviewed.schedule.interval,
        nextReviewDate: reviewed.schedule.nextReviewDate,
        lapses: reviewed.word.lapses,
      },
    };
  } catch (error) {
    return {
      ok: false,
      code: 'BAD_RESPONSE',
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
