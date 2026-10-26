import type { ReviewQuality } from '../db/types';
import { addDays, toDateKey } from '../shared/date';

/**
 * SM-2（SuperMemo 2 / 艾宾浩斯间隔重复）算法引擎。
 *
 * 设计约束：
 *  1. 纯函数、零依赖（不引用 Dexie、不引用 React、不触碰 DOM），可直接单测；
 *  2. 只做「输入评分 -> 输出下次复习时间」，持久化由 ReviewService 负责；
 *  3. 所有可调参数集中在 DEFAULT_CONFIG，便于后续按用户偏好微调。
 */

/** 难度因子下限，低于此值复习间隔会退化得过快 */
export const MIN_EASE_FACTOR = 1.3;
/** 新词初始难度因子 */
export const DEFAULT_EASE_FACTOR = 2.5;
/** 判定「记住」的最低评分，低于该值视为遗忘（lapse） */
export const PASS_THRESHOLD = 3;
/** 单次复习间隔上限，防止无限膨胀 */
export const MAX_INTERVAL_DAYS = 365 * 2;

export interface SM2Config {
  /** 首次答对后的间隔（天） */
  firstInterval: number;
  /** 第二次答对后的间隔（天） */
  secondInterval: number;
  /** 遗忘后的重来间隔（天） */
  lapseInterval: number;
  maxInterval: number;
}

export const DEFAULT_CONFIG: SM2Config = {
  firstInterval: 1,
  secondInterval: 6,
  lapseInterval: 1,
  maxInterval: MAX_INTERVAL_DAYS,
};

/** 调度所需的记忆状态（对应 Word 上的三个字段） */
export interface SM2State {
  /** 连续答对次数 n */
  repetitions: number;
  /** 当前间隔（天） */
  interval: number;
  /** 难度因子 EF */
  easeFactor: number;
}

/** 调度结果 */
export interface SM2Schedule extends SM2State {
  /** 下次复习日期 YYYY-MM-DD */
  nextReviewDate: string;
  /** 本次是否判定为遗忘 */
  lapsed: boolean;
  /** 易错次数增量（0 或 1） */
  lapseDelta: number;
}

/** 新词的初始状态 */
export function createInitialState(): SM2State {
  return { repetitions: 0, interval: 0, easeFactor: DEFAULT_EASE_FACTOR };
}

/** 把任意数值收敛到合法的 0~5 评分 */
export function clampQuality(quality: number): ReviewQuality {
  const q = Math.round(quality);
  if (q < 0) return 0;
  if (q > 5) return 5;
  return q as ReviewQuality;
}

/**
 * EF 更新公式（SuperMemo 原始定义）：
 *   EF' = EF + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))
 * q = 5 -> +0.10，q = 4 -> +0.0，q = 3 -> -0.14，q = 0 -> -0.80
 */
export function nextEaseFactor(easeFactor: number, quality: ReviewQuality): number {
  const delta = 0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02);
  return Math.max(MIN_EASE_FACTOR, round2(easeFactor + delta));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * 核心调度函数。
 *
 * @param state   当前记忆状态
 * @param quality 用户评分 0~5（< 3 视为遗忘）
 * @param options.today    基准日期 YYYY-MM-DD，默认今天
 * @param options.config   算法参数，默认 DEFAULT_CONFIG
 */
export function schedule(
  state: SM2State,
  quality: number,
  options: { today?: string; config?: SM2Config } = {},
): SM2Schedule {
  const q = clampQuality(quality);
  const cfg = options.config ?? DEFAULT_CONFIG;
  const today = options.today ?? toDateKey();

  const easeFactor = nextEaseFactor(state.easeFactor, q);
  const lapsed = q < PASS_THRESHOLD;

  let repetitions: number;
  let interval: number;

  if (lapsed) {
    // 遗忘：连续答对计数归零，从 lapseInterval 天重新开始，但 EF 保留（已下调）
    repetitions = 0;
    interval = cfg.lapseInterval;
  } else {
    repetitions = state.repetitions + 1;
    if (repetitions === 1) {
      interval = cfg.firstInterval;
    } else if (repetitions === 2) {
      interval = cfg.secondInterval;
    } else {
      interval = Math.round(Math.max(state.interval, 1) * easeFactor);
    }
  }

  interval = Math.min(Math.max(interval, 1), cfg.maxInterval);

  return {
    repetitions,
    interval,
    easeFactor,
    nextReviewDate: addDays(today, interval),
    lapsed,
    lapseDelta: lapsed ? 1 : 0,
  };
}

/**
 * UI 辅助：给定当前状态，预览「如果我打 N 分，下次间隔是多少天」。
 * 供复习面板在评分按钮上显示 "+1天 / +6天 / +15天"。
 */
export function previewIntervals(
  state: SM2State,
  options: { config?: SM2Config } = {},
): Record<ReviewQuality, number> {
  const cfg = options.config ?? DEFAULT_CONFIG;
  const entries = [0, 1, 2, 3, 4, 5] as ReviewQuality[];
  return entries.reduce(
    (acc, q) => {
      acc[q] = schedule(state, q, { config: cfg }).interval;
      return acc;
    },
    {} as Record<ReviewQuality, number>,
  );
}
