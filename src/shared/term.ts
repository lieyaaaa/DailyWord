/**
 * 划词判定规则（纯函数，可单测）。
 *
 * 抽到这里而不是写在 Content Script 内部，是为了能脱离浏览器环境直接跑测试：
 * `npm run build` 之外，随时可以用 esbuild 打包后在 Node 里验证规则是否符合预期。
 *
 * 支持：单个单词、英文词组（空格）、连字符、撇号、缩写点号、数字开头的技术词。
 * 例如：abandon / Model Context Protocol / node.js / state-of-the-art / GPT-4。
 * 拒绝：中文长句、整段文本、含换行的内容（防止误把一大段话塞进词库）。
 */

/** 单个词条最大字符数 */
export const MAX_TERM_LENGTH = 64;
/** 词组最多允许的词数 */
export const MAX_WORD_COUNT = 6;

/** 词条归一化：去首尾空格、转小写、合并空白 */
export function normalizeTerm(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** 去掉选中文本首尾的标点，保留原始大小写作为 display */
export function cleanSelection(raw: string): string {
  return raw
    .replace(/^[\s"'“”‘’.,;:!?()[\]{}<>《》【】、，。！？；：]+/, '')
    .replace(/[\s"'“”‘’.,;:!?()[\]{}<>《》【】、，。！？；：]+$/, '')
    .trim();
}

/** 是否符合「单词 / 英文词组」特征 */
export function isTermLike(raw: string): boolean {
  const text = normalizeTerm(raw);
  if (text.length < 1 || text.length > MAX_TERM_LENGTH) return false;
  if (/[\n\r\t]/.test(text)) return false; // 多行选区不当作词条
  if (!/^[a-z0-9][a-z0-9 .'’&-]*$/.test(text)) return false;

  const words = text.split(' ').filter(Boolean);
  if (words.length < 1 || words.length > MAX_WORD_COUNT) return false;
  // 至少要有一个字母，避免把「2024」这类纯数字录进词库
  return /[a-z]/.test(text);
}
