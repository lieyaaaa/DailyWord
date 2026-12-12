/**
 * 日期工具：全项目统一使用本地时区的 YYYY-MM-DD 字符串作为「日期键」。
 * 不使用 toISOString()，避免 UTC 偏移导致跨天问题。
 */

const pad = (n: number): string => String(n).padStart(2, '0');

/** Date -> YYYY-MM-DD（本地时区） */
export function toDateKey(date: Date = new Date()): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** YYYY-MM-DD -> Date（本地零点） */
export function fromDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}

/** 在日期键上加减天数 */
export function addDays(key: string, days: number): string {
  const date = fromDateKey(key);
  date.setDate(date.getDate() + days);
  return toDateKey(date);
}

/** 两个日期键相差天数（b - a） */
export function diffDays(a: string, b: string): number {
  const ms = fromDateKey(b).getTime() - fromDateKey(a).getTime();
  return Math.round(ms / 86_400_000);
}

/** 是否到期：next <= today */
export function isDue(nextReviewDate: string, today: string = toDateKey()): boolean {
  return nextReviewDate <= today;
}

/**
 * 单词级到期判定（含日内精确调度）：
 *  - nextReviewDate < today          -> 肯定到期（含漏掉的日内复习）
 *  - nextReviewDate == today 且无 dueAt -> 当天零点起到期（旧行为）
 *  - nextReviewDate == today 且有 dueAt -> 时间到了才到期
 *
 * wordRepo 的索引查询（nextReviewDate <= today）只做粗筛，必须再过这道滤网，
 * 否则「今天 22:00 该复习」的词早上 8 点就混进队列了。
 */
export function isWordDue(
  word: { nextReviewDate: string; dueAt?: number },
  today: string = toDateKey(),
  now: number = Date.now(),
): boolean {
  if (word.nextReviewDate < today) return true;
  if (word.nextReviewDate > today) return false;
  return word.dueAt == null || word.dueAt <= now;
}
