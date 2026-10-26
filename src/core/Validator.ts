import { levenshtein, normalizeWord, similarity, tokenize } from '../shared/text';

/**
 * 拼写检查器（V2 起从「造句合格判定器」降级而来）。
 *
 * 变更背景：V2 引入了 LLM 人机协同造句（见 SentenceCoachService / LLMService），
 * 句子是否合格由 LLM 评分决定，本模块不再判定句子是否通过。
 * 保留的能力：目标词命中检查 + Levenshtein 拼写体检，作为纯离线兜底与输入辅助。
 *
 * `validateSentence` 标记为 deprecated，仅用于离线降级路径，不要在新代码中调用。
 */

/** 评分权重与阈值 */
export interface ValidatorOptions {
  /** 最短字符数 */
  minLength: number;
  /** 最长字符数 */
  maxLength: number;
  /** 最少单词数 */
  minWordCount: number;
  /** 允许的最少不重复单词数 */
  minUniqueWordCount: number;
  /** 是否做拼写体检 */
  spellCheck: boolean;
  /** 超过该数量的疑似拼写错误即判不通过 */
  maxTypos: number;
}

export const DEFAULT_VALIDATOR_OPTIONS: ValidatorOptions = {
  minLength: 12,
  maxLength: 240,
  minWordCount: 4,
  minUniqueWordCount: 3,
  spellCheck: true,
  maxTypos: 1,
};

export interface SentenceValidationInput {
  /** 用户提交的句子 */
  sentence: string;
  /** 目标单词 */
  target: string;
  /** 内置例句，用于防复制粘贴（可选） */
  example?: string;
  /** 额外已知词表（离线词典 / 用户词表），用于拼写体检 */
  knownWords?: Iterable<string>;
}

export interface TypoSuspect {
  token: string;
  suggestion?: string;
  distance: number;
}

export interface SentenceValidationResult {
  passed: boolean;
  /** 0~100 的质量分 */
  score: number;
  /** 句中命中的目标词形式 */
  matchedToken?: string;
  /** 命中形式与目标词的相似度 */
  targetSimilarity: number;
  /** 疑似拼写错误列表 */
  typos: TypoSuspect[];
  /** 不通过原因（中文，可直接展示） */
  reasons: string[];
  stats: {
    length: number;
    wordCount: number;
    uniqueWordCount: number;
  };
}

/**
 * 内置高频词表：仅用于拼写体检的「已知词」基线，
 * 不在此表中的 token 会被视为合法生词，不会误报。
 */
const COMMON_WORDS = new Set([
  'a','about','after','again','all','also','am','an','and','any','are','as','at','back','be','because','been','before','being','between','both','but','by','came','can','come','could','day','did','do','does','doing','done','dont','down','each','even','every','few','find','first','for','from','get','give','go','going','good','great','had','has','have','he','her','here','him','his','how','i','if','in','into','is','it','its','just','know','last','learn','life','like','little','long','look','made','make','man','many','may','me','mean','might','more','most','much','must','my','need','never','new','next','no','not','now','of','off','often','on','one','only','or','other','our','out','over','own','people','put','really','right','said','same','saw','say','see','she','should','since','so','some','something','still','such','take','than','that','the','their','them','then','there','these','they','thing','think','this','those','though','thought','through','time','to','today','too','two','under','until','up','us','use','used','using','very','want','was','way','we','well','went','were','what','when','where','which','while','who','why','will','with','without','word','work','world','would','write','year','yes','yet','you','your',
]);

/** 生成目标词的常见词形变体 */
export function generateVariants(word: string): string[] {
  const w = normalizeWord(word);
  const out = new Set<string>([w]);

  const add = (s: string) => {
    if (s.length > 1) out.add(s);
  };

  add(`${w}s`);
  add(`${w}es`);
  add(`${w}ed`);
  add(`${w}ing`);

  if (w.endsWith('e')) {
    const stem = w.slice(0, -1);
    add(`${stem}ing`);
    add(`${stem}ed`);
    add(`${stem}es`);
  }
  if (w.endsWith('y')) {
    const stem = w.slice(0, -1);
    add(`${stem}ies`);
    add(`${stem}ied`);
    add(`${stem}ying`);
  }
  // CVC 双写末辅音：stop -> stopped / stopping
  if (/[^aeiou][aeiou][^aeiouy]$/.test(w)) {
    add(`${w}${w.slice(-1)}ed`);
    add(`${w}${w.slice(-1)}ing`);
  }
  // 形容词 -> 副词：persistent -> persistently
  add(`${w}ly`);
  add(`${w}ally`);

  return [...out];
}

/** 按词长自适应的编辑距离容差 */
function tolerance(len: number): number {
  if (len <= 4) return 0;
  if (len <= 7) return 1;
  return 2;
}

/**
 * 拼写体检：找出句中被写错的「已知词」并给出修正建议。
 * 不在已知词表中的 token 被视为合法生词，不会误报。
 *
 * @param sentence 待检查的句子
 * @param knownWords 已知词基准（内置高频词 + 离线词典 + 目标词变体）
 */
export function checkSpelling(sentence: string, knownWords?: Iterable<string>): TypoSuspect[] {
  const known = new Set<string>(COMMON_WORDS);
  if (knownWords) {
    for (const w of knownWords) known.add(normalizeWord(w));
  }

  const typos: TypoSuspect[] = [];
  for (const token of tokenize(sentence)) {
    if (token.length < 4 || known.has(token)) continue;
    let nearest: { word: string; distance: number } | undefined;
    for (const w of known) {
      const d = levenshtein(token, w);
      if (d > 0 && d <= tolerance(w.length) && (!nearest || d < nearest.distance)) {
        nearest = { word: w, distance: d };
      }
    }
    if (nearest) typos.push({ token, suggestion: nearest.word, distance: nearest.distance });
  }
  return typos;
}

/**
 * 校验用户造句。
 *
 * @deprecated V2 起造句是否合格由 LLM 评分决定（SentenceCoachService），
 * 本函数仅作离线兜底，不要在新增代码中调用；需要拼写检查请用 checkSpelling。
 */
export function validateSentence(
  input: SentenceValidationInput,
  options: Partial<ValidatorOptions> = {},
): SentenceValidationResult {
  const opt: ValidatorOptions = { ...DEFAULT_VALIDATOR_OPTIONS, ...options };
  const reasons: string[] = [];
  const raw = input.sentence.trim();
  const tokens = tokenize(raw);
  const uniqueWordCount = new Set(tokens).size;

  const target = normalizeWord(input.target);
  const variants = generateVariants(target);

  /* ---------- 1. 基础质量 ---------- */
  if (raw.length < opt.minLength) reasons.push(`句子太短，至少需要 ${opt.minLength} 个字符`);
  if (raw.length > opt.maxLength) reasons.push(`句子过长，请控制在 ${opt.maxLength} 个字符以内`);
  if (tokens.length < opt.minWordCount) reasons.push(`句子至少要包含 ${opt.minWordCount} 个单词`);
  if (uniqueWordCount < opt.minUniqueWordCount) reasons.push('句子内容过于重复，请换一个更丰富的表达');

  /* ---------- 2. 目标词命中 ---------- */
  let matchedToken: string | undefined;
  let targetSimilarity = 0;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const token of tokens) {
    for (const variant of variants) {
      const distance = levenshtein(token, variant);
      const tol = tolerance(variant.length);
      if (distance <= tol && distance < bestDistance) {
        bestDistance = distance;
        matchedToken = token;
        targetSimilarity = similarity(token, variant);
      }
    }
  }

  if (!matchedToken) {
    reasons.push(`句子中未找到目标词「${input.target}」或其词形变化`);
  }

  /* ---------- 3. 拼写体检 ---------- */
  const known = new Set<string>([...COMMON_WORDS, ...variants]);
  if (input.knownWords) {
    for (const w of input.knownWords) known.add(normalizeWord(w));
  }

  const typos: TypoSuspect[] = [];
  if (opt.spellCheck) {
    for (const token of tokens) {
      if (token.length < 4 || known.has(token)) continue;
      // 只在「接近某个已知词但没写对」时判定为疑似拼写错误
      let nearest: { word: string; distance: number } | undefined;
      for (const w of known) {
        const d = levenshtein(token, w);
        if (d > 0 && d <= tolerance(w.length) && (!nearest || d < nearest.distance)) {
          nearest = { word: w, distance: d };
        }
      }
      if (nearest) typos.push({ token, suggestion: nearest.word, distance: nearest.distance });
    }
    if (typos.length > opt.maxTypos) {
      reasons.push(`存在 ${typos.length} 处疑似拼写错误，请检查后再提交`);
    }
  }

  /* ---------- 4. 防抄袭 ---------- */
  if (input.example && normalizeWord(input.example) === normalizeWord(raw)) {
    reasons.push('请不要直接照抄例句');
  }

  const lengthScore = raw.length >= opt.minLength ? 25 : Math.round((raw.length / opt.minLength) * 25);
  const wordScore = tokens.length >= opt.minWordCount ? 25 : Math.round((tokens.length / opt.minWordCount) * 25);
  const targetScore = matchedToken ? Math.round(30 * targetSimilarity) + (bestDistance === 0 ? 10 : 0) : 0;
  const typoPenalty = Math.min(typos.length, 4) * 5;
  const score = Math.max(0, Math.min(100, lengthScore + wordScore + targetScore - typoPenalty));

  return {
    passed: reasons.length === 0,
    score,
    matchedToken,
    targetSimilarity: Number(targetSimilarity.toFixed(2)),
    typos,
    reasons,
    stats: { length: raw.length, wordCount: tokens.length, uniqueWordCount },
  };
}

/** 只做「是否包含目标词」的快速判定，用于输入过程中的即时反馈 */
export function containsTarget(sentence: string, target: string): boolean {
  const tokens = tokenize(sentence);
  const variants = generateVariants(target);
  return tokens.some((token) =>
    variants.some((variant) => levenshtein(token, variant) <= tolerance(variant.length)),
  );
}
