/** 通用文本处理工具（纯函数，无副作用，可单测） */

/** 词条归一化：去首尾空格、转小写、合并空白 */
export function normalizeWord(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** 句子切词：只保留字母与撇号，其余按分隔符处理 */
export function tokenize(sentence: string): string[] {
  return sentence
    .toLowerCase()
    .split(/[^a-z']+/)
    .filter(Boolean);
}

/**
 * 标准 Levenshtein 编辑距离（滚动数组实现，O(min(n,m)) 空间）。
 */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  // 保证 b 是较长的那个，减少空间占用
  if (a.length > b.length) {
    const t = a;
    a = b;
    b = t;
  }

  let prev = new Array<number>(a.length + 1);
  let cur = new Array<number>(a.length + 1);
  for (let i = 0; i <= a.length; i += 1) prev[i] = i;

  for (let j = 1; j <= b.length; j += 1) {
    cur[0] = j;
    const bj = b.charAt(j - 1);
    for (let i = 1; i <= a.length; i += 1) {
      const cost = a.charAt(i - 1) === bj ? 0 : 1;
      cur[i] = Math.min(prev[i] + 1, cur[i - 1] + 1, prev[i - 1] + cost);
    }
    const t = prev;
    prev = cur;
    cur = t;
  }
  return prev[a.length] as number;
}

/** 归一化相似度：1 - distance / max(len) */
export function similarity(a: string, b: string): number {
  const max = Math.max(a.length, b.length);
  if (max === 0) return 1;
  return 1 - levenshtein(a, b) / max;
}
