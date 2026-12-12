import type { ReviewQuality } from '../db/types';
import { addDays, toDateKey } from '../shared/date';

/**
 * SM-2 + 艾宾浩斯两阶段间隔重复引擎（V3）。
 *
 * 参照市面背单词应用（Anki / 墨墨 / 百词斩）对艾宾浩斯遗忘曲线的落地方式，
 * 把单词生命周期分成两个阶段：
 *
 *  1. 学习阶段（Learning）：新词、以及遗忘（lapse）后回炉的词，
 *     走固定的艾宾浩斯阶梯（含日内分钟级步骤，复习多次而非一天一次）：
 *        5min -> 30min -> 12h -> 1天 -> 2天 -> 4天 -> 7天 -> 15天
 *     阶段内评分决定步进速度：「脱口而出」跳一步，「有点印象」原地重复，
 *     低于及格线直接回到第一步。走完阶梯即「毕业」。
 *
 *  2. 复习阶段（Review）：毕业词按 SM-2 公式膨胀间隔
 *        next = prev * EF * modifier
 *     在经典 SM-2 之上叠加市面应用验证过的修正：
 *      - Easy bonus（Anki）：q=5 额外 ×1.3，减少熟词的无效复习；
 *      - Hard multiplier（Anki）：q=3 只 ×1.2（原 SM-2 会用被拉低的 EF 相乘，
 *        双重惩罚导致间隔塌陷过快）；
 *      - Fuzz（Anki）：间隔 > 3 天时随机 ±5% 抖动，避免大量单词在同一天到期；
 *      - 遗忘回炉：不把 interval 清零重算，而是按 Anki 的 new-interval 思路
 *        回到学习阶梯，但保留「毕业间隔」的印象（见 lapse）。
 *
 * 设计约束（不变）：
 *  1. 纯函数、零依赖，可直接单测；
 *  2. 只做「输入评分 -> 输出下次复习时间」，持久化由 ReviewService 负责；
 *  3. 所有可调参数集中在 DEFAULT_CONFIG / PRESETS。
 */

/** 难度因子下限，低于此值复习间隔会退化得过快 */
export const MIN_EASE_FACTOR = 1.3;
/** 新词初始难度因子 */
export const DEFAULT_EASE_FACTOR = 2.5;
/** 判定「记住」的最低评分，低于该值视为遗忘（lapse） */
export const PASS_THRESHOLD = 3;
/** 复习阶段间隔上限，防止无限膨胀 */
export const MAX_INTERVAL_DAYS = 365 * 2;

/**
 * 学习阶段的艾宾浩斯阶梯，单位分钟。
 * 前三步（5min / 30min / 12h）是日内复习，靠 Word.dueAt 精确到分钟调度；
 * 从 1 天起退化为按天调度（nextReviewDate）。
 */
export const LEARNING_STEPS_MINUTES = [5, 30, 12 * 60, 1440, 2 * 1440, 4 * 1440, 7 * 1440, 15 * 1440] as const;
/** 毕业所需的连续答对步数（= 阶梯长度） */
export const GRADUATE_STEPS = LEARNING_STEPS_MINUTES.length;
/** 毕业时的间隔（阶梯最后一步，天） */
export const GRADUATE_INTERVAL_DAYS = LEARNING_STEPS_MINUTES[GRADUATE_STEPS - 1] / 1440;

/** 一天的分钟数 */
const MINUTES_PER_DAY = 1440;
/** 一天的毫秒数 */
const MS_PER_DAY = 86_400_000;

export interface SM2Config {
  /** 遗忘后的重来间隔（天）——回炉起步用的兜底值 */
  lapseInterval: number;
  /** q=5 的 easy bonus 倍率 */
  easyBonus: number;
  /** q=3 的 hard 倍率 */
  hardMultiplier: number;
  /** 间隔整体缩放（>1 更激进，<1 更保守），墨墨式「记忆模式」的入口 */
  intervalScale: number;
  /** fuzz 抖动幅度（0~1），0 关闭 */
  fuzzRatio: number;
  maxInterval: number;
}

export const DEFAULT_CONFIG: SM2Config = {
  lapseInterval: 1,
  easyBonus: 1.3,
  hardMultiplier: 1.2,
  intervalScale: 1.0,
  fuzzRatio: 0.05,
  maxInterval: MAX_INTERVAL_DAYS,
};

/** 记忆模式预设（参照墨墨的「记忆模式」与 Anki 的 deck preset） */
export const PRESETS: Record<'relaxed' | 'standard' | 'intensive', SM2Config> = {
  // 保守：间隔整体打折，适合考前抱佛脚、想多见几遍
  relaxed: { ...DEFAULT_CONFIG, intervalScale: 0.75, easyBonus: 1.2 },
  // 标准：默认
  standard: { ...DEFAULT_CONFIG },
  // 激进：间隔放大、遗忘后也不再大副回退，适合基础较好的用户
  intensive: { ...DEFAULT_CONFIG, intervalScale: 1.25, easyBonus: 1.4 },
};

/** 调度所需的记忆状态（对应 Word 上的字段） */
export interface SM2State {
  /** 连续答对次数 n。学习阶段同时充当阶梯步数指针 */
  repetitions: number;
  /** 当前间隔（天）。学习阶段允许小数（5min = 5/1440 天） */
  interval: number;
  /** 难度因子 EF */
  easeFactor: number;
  /**
   * 所处阶段。升级前的旧数据没有这个字段：
   * 旧引擎从第一次复习起就走天级膨胀（1/6/×EF），不存在日内阶梯，
   * 因此按「repetitions > 0 或 interval >= 1 天 => 已在复习期」归类，避免
   * 老用户的词被拉回 5 分钟重学。
   */
  phase?: 'learning' | 'review';
}

/** 调度结果 */
export interface SM2Schedule extends SM2State {
  /** 下次复习日期 YYYY-MM-DD（按天调度的词用它） */
  nextReviewDate: string;
  /**
   * 下次复习的精确时间戳（毫秒）。
   * 仅日内复习（间隔 < 1 天）时设置：此时 nextReviewDate 是「今天」，是否到期
   * 由 dueAt <= now 决定。按天调度时为 undefined（当天零点起即到期，与旧行为一致）。
   */
  dueAt?: number;
  /** 本次是否判定为遗忘 */
  lapsed: boolean;
  /** 易错次数增量（0 或 1） */
  lapseDelta: number;
  /** 本次调度后所处阶段 */
  phase: 'learning' | 'review';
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

/** 分钟数 -> 间隔（天，小数）。保留 8 位小数：5min = 0.00347222 天，
 *  4 位小数会引入 2 秒级误差（V3 实测 5 分钟变成 5 分 02 秒） */
function minutesToDays(minutes: number): number {
  return Math.round((minutes / MINUTES_PER_DAY) * 1e8) / 1e8;
}

/** 间隔（天）-> 距离现在的毫秒数 */
function daysToMs(days: number): number {
  return Math.round(days * MS_PER_DAY);
}

/** fuzz：给间隔加 ±ratio 抖动，防止大量词同一天到期。短间隔（<=3 天）不加。 */
function applyFuzz(intervalDays: number, ratio: number): number {
  if (ratio <= 0 || intervalDays <= 3) return intervalDays;
  const jitter = 1 + (Math.random() * 2 - 1) * ratio;
  return intervalDays * jitter;
}

/** 由到期间隔（天）生成 nextReviewDate + 可选 dueAt */
function buildDueFields(intervalDays: number, now: number, today: string): Pick<SM2Schedule, 'nextReviewDate' | 'dueAt'> {
  if (intervalDays < 1) {
    // 日内复习：nextReviewDate 锚在「今天」，让 IndexedDB 的 nextReviewDate<=today 索引
    // 一定能查到；精确到期时刻交给 dueAt 过滤
    const dueAt = now + daysToMs(intervalDays);
    const dueDate = new Date(dueAt);
    // 极端情况（手动改系统时间等）导致跨天：day key 跟着走，避免出现「今天查不到、明天因 dueAt 过期反而漏判」
    return { nextReviewDate: toDateKey(dueDate), dueAt };
  }
  return { nextReviewDate: addDays(today, Math.round(intervalDays)), dueAt: undefined };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * 判定单词当前所处阶段。
 * 显式 phase 优先；旧数据（无 phase）按上文注释的规则归类。
 */
export function resolvePhase(state: SM2State): 'learning' | 'review' {
  if (state.phase) return state.phase;
  if (state.repetitions <= 0 && state.interval < 1) return 'learning';
  return 'review';
}

/**
 * 核心调度函数。
 *
 * @param state   当前记忆状态
 * @param quality 用户评分 0~5（< 3 视为遗忘）
 * @param options.today    基准日期 YYYY-MM-DD，默认今天
 * @param options.now     基准时间戳（毫秒），默认 Date.now()
 * @param options.config  算法参数，默认 DEFAULT_CONFIG
 */
export function schedule(
  state: SM2State,
  quality: number,
  options: { today?: string; now?: number; config?: SM2Config } = {},
): SM2Schedule {
  const q = clampQuality(quality);
  const cfg = options.config ?? DEFAULT_CONFIG;
  const now = options.now ?? Date.now();
  const today = options.today ?? toDateKey(new Date(now));

  const easeFactor = nextEaseFactor(state.easeFactor, q);
  const lapsed = q < PASS_THRESHOLD;

  let repetitions: number;
  let interval: number;
  let phase: 'learning' | 'review';

  if (lapsed) {
    // ---- 遗忘回炉：回到学习阶梯第一步，计数归零（EF 已下调，保留） ----
    repetitions = 0;
    interval = minutesToDays(LEARNING_STEPS_MINUTES[0]);
    phase = 'learning';
  } else if (resolvePhase(state) === 'learning') {
    phase = 'learning';
    // 步进：q=5 跳一步，q=4 走一步，q=3 原地重复（Anki 的 Hard 规则）
    const current = Math.max(state.repetitions, 0);
    const target = q === 5 ? current + 2 : q === 4 ? current + 1 : Math.max(current, 1);
    repetitions = Math.min(target, GRADUATE_STEPS);
    if (repetitions >= GRADUATE_STEPS) {
      // 走完阶梯毕业：以毕业间隔（15 天）为起点进入复习阶段
      phase = 'review';
      interval = GRADUATE_INTERVAL_DAYS;
    } else {
      interval = minutesToDays(LEARNING_STEPS_MINUTES[repetitions - 1]);
    }
  } else {
    // ---- 复习阶段：SM-2 间隔膨胀 + Anki 修正 ----
    phase = 'review';
    repetitions = state.repetitions + 1;
    const prev = Math.max(state.interval, 1);
    let raw: number;
    if (q === 3) {
      // hard：不再用被拉低的 EF 相乘（双重惩罚），直接乘固定倍率
      raw = prev * cfg.hardMultiplier;
    } else if (q === 5) {
      raw = prev * easeFactor * cfg.easyBonus;
    } else {
      raw = prev * easeFactor;
    }
    raw = raw * cfg.intervalScale;
    interval = applyFuzz(raw, cfg.fuzzRatio);
  }

  interval = Math.min(Math.max(interval, 1 / MINUTES_PER_DAY), cfg.maxInterval);
  // 天级调度取整到天；分钟级保留精度
  const due = buildDueFields(interval, now, today);

  return {
    repetitions,
    // 天级间隔保留两位小数即可；日内间隔（< 1 天）必须保留完整精度，
    // round2 会把 5 分钟抹成 0、30 分钟抹成 0.02（V3 实测踩坑）
    interval: interval >= 1 ? round2(interval) : Math.round(interval * 1e8) / 1e8,
    easeFactor,
    lapsed,
    lapseDelta: lapsed ? 1 : 0,
    phase,
    ...due,
  };
}

/** 间隔（天，可小数）-> 按钮文案："+5分钟 / +12小时 / +3天" */
export function formatInterval(days: number): string {
  const minutes = days * MINUTES_PER_DAY;
  if (minutes < 1) return '稍后';
  if (minutes < 60) return `+${Math.max(1, Math.round(minutes))}分钟`;
  if (minutes < MINUTES_PER_DAY) return `+${Math.round(minutes / 60)}小时`;
  return `+${Math.round(days)}天`;
}

/**
 * UI 辅助：给定当前状态，预览「如果我打 N 分，下次间隔是多少天」。
 * 供复习面板在评分按钮上显示 "+5分钟 / +1天 / +15天"。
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
