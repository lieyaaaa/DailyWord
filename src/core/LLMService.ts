import type { ReviewQuality } from '../db/types';
import { env } from '../shared/env';
import { getChrome } from '../shared/chrome';

/**
 * LLM 服务：为「造句人机协同」提供两个能力
 *   1. generateSentence  —— 为目标单词生成一个英文例句
 *   2. gradeTranslation  —— 对用户给出的中文翻译打分并给出点评
 *
 * 设计约束：
 *  - 所有网络请求必须在 try/catch 中，并带 AbortController 超时，绝不阻塞 UI；
 *  - 统一返回 LLMResult 判别联合，调用方不需要写 try/catch；
 *  - API Key 优先级：chrome.storage（运行时在设置页填写，不进代码） > 构建期环境变量；
 *  - 不假设模型一定返回纯 JSON，解析时做了「提取首个 JSON 块」的兜底。
 */

export type LLMProvider = 'zhipu' | 'openrouter' | 'custom';

export type LLMErrorCode =
  | 'NO_API_KEY'
  | 'NO_PERMISSION'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'BAD_RESPONSE'
  | 'PARSE';

export interface LLMFailure {
  ok: false;
  code: LLMErrorCode;
  message: string;
}

export type LLMResult<T> = { ok: true; data: T } | LLMFailure;

export interface LLMSettings {
  provider: LLMProvider;
  model: string;
  apiKey: string;
  baseUrl: string;
  timeoutMs: number;
  /** 判定掌握的分数线（0~100） */
  passScore: number;
}

export interface GeneratedSentence {
  sentence: string;
  /** LLM 给出的参考译文（供用户在作答后对照，界面可隐藏） */
  referenceTranslation?: string;
  model: string;
}

export interface GradedTranslation {
  score: number;
  passed: boolean;
  /** 折算后的 SM-2 评分 */
  quality: ReviewQuality;
  comment: string;
  suggestion?: string;
  model: string;
}

const STORAGE_KEY = 'llmSettings';

const PROVIDER_PRESET: Record<LLMProvider, { baseUrl: string; model: string; keyEnv: string }> = {
  zhipu: {
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4-flash', // 智谱免费模型
    keyEnv: 'VITE_ZHIPU_API_KEY',
  },
  openrouter: {
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'meta-llama/llama-3.3-70b-instruct:free', // OpenRouter 免费模型，可自行替换
    keyEnv: 'VITE_OPENROUTER_API_KEY',
  },
  custom: {
    baseUrl: '',
    model: '',
    keyEnv: '',
  },
};

/** 需要用户授权的主机权限（写入 manifest 的 optional_host_permissions） */
export function hostOriginsFor(provider: LLMProvider, baseUrl = ''): string[] {
  if (provider === 'zhipu') return ['https://open.bigmodel.cn/*'];
  if (provider === 'openrouter') return ['https://openrouter.ai/*'];
  try {
    const url = new URL(baseUrl);
    return [`${url.origin}/*`];
  } catch {
    return [];
  }
}

/** 读取扰动：优先运行时设置（chrome.storage），其次构建期环境变量 */
export async function loadLLMSettings(): Promise<LLMSettings> {
  let stored: Partial<LLMSettings> = {};
  try {
    const storage = getChrome()?.storage?.local;
    if (storage) {
      stored = await new Promise<Partial<LLMSettings>>((resolve) => {
        storage.get(STORAGE_KEY, (items: Record<string, unknown>) => {
          resolve((items?.[STORAGE_KEY] as Partial<LLMSettings>) ?? {});
        });
      });
    }
  } catch {
    stored = {};
  }

  const provider: LLMProvider = normalizeProvider(stored.provider ?? env.llmProvider);
  const preset = PROVIDER_PRESET[provider];
  const envKey =
    provider === 'zhipu' ? env.zhipuApiKey : provider === 'openrouter' ? env.openrouterApiKey : '';

  return {
    provider,
    model: stored.model || env.llmModel || preset.model,
    apiKey: stored.apiKey || envKey || '',
    baseUrl: stored.baseUrl || env.llmBaseUrl || preset.baseUrl,
    timeoutMs: stored.timeoutMs || env.llmTimeoutMs,
    passScore: stored.passScore || env.llmPassScore,
  };
}

export async function saveLLMSettings(patch: Partial<LLMSettings>): Promise<LLMSettings> {
  const current = await loadLLMSettings();
  const next: LLMSettings = { ...current, ...patch };
  try {
    const storage = getChrome()?.storage?.local;
    if (storage) await storage.set({ [STORAGE_KEY]: next });
  } catch {
    /* 非插件环境忽略 */
  }
  return next;
}

function normalizeProvider(value: unknown): LLMProvider {
  const v = String(value ?? '').toLowerCase();
  return v === 'openrouter' || v === 'custom' ? v : 'zhipu';
}

/* ------------------------------------------------------------------ */

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

async function chat(
  messages: ChatMessage[],
  settings: LLMSettings,
  options: { jsonMode?: boolean; temperature?: number } = {},
): Promise<LLMResult<string>> {
  if (!settings.apiKey) {
    return {
      ok: false,
      code: 'NO_API_KEY',
      message:
        `未配置 ${settings.provider === 'zhipu' ? '智谱' : settings.provider === 'openrouter' ? 'OpenRouter' : '自定义服务'} 的 API Key，` +
        '请在「设置」页填写，或在 .env.local 中配置 VITE_ZHIPU_API_KEY / VITE_OPENROUTER_API_KEY 后重新构建。',
    };
  }
  if (!settings.baseUrl) {
    return { ok: false, code: 'NO_API_KEY', message: '缺少 LLM 服务地址，请在设置页补全 Base URL。' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(settings.timeoutMs, 1000));

  try {
    const response = await fetch(`${settings.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.apiKey}`,
        ...(settings.provider === 'openrouter'
          ? { 'HTTP-Referer': 'https://word-buddy.local', 'X-Title': 'WordBuddy' }
          : {}),
      },
      body: JSON.stringify({
        model: settings.model,
        messages,
        temperature: options.temperature ?? 0.7,
        ...(options.jsonMode ? { response_format: { type: 'json_object' } } : {}),
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      if (response.status === 401 || response.status === 403) {
        return { ok: false, code: 'NO_API_KEY', message: `API Key 无效或无权访问（HTTP ${response.status}）` };
      }
      return {
        ok: false,
        code: 'BAD_RESPONSE',
        message: `模型服务返回异常 HTTP ${response.status}${text ? `：${text.slice(0, 160)}` : ''}`,
      };
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string }; text?: string }>;
    };
    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || content.trim().length === 0) {
      return { ok: false, code: 'BAD_RESPONSE', message: '模型返回内容为空' };
    }
    return { ok: true, data: content };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return { ok: false, code: 'TIMEOUT', message: `请求超时（${settings.timeoutMs}ms），请重试或调大超时时间` };
    }
    if (error instanceof TypeError) {
      return {
        ok: false,
        code: 'NO_PERMISSION',
        message:
          '请求被浏览器拦截，通常是缺少主机权限：请在设置页点击「授权网络访问」，允许插件访问模型服务域名。',
      };
    }
    return {
      ok: false,
      code: 'NETWORK',
      message: error instanceof Error ? error.message : String(error),
    };
  } finally {
    clearTimeout(timer);
  }
}

/** 从模型输出中提取第一个完整 JSON 对象 */
export function extractJsonObject(raw: string): string | null {
  const cleaned = raw
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/, '')
    .trim();
  try {
    JSON.parse(cleaned);
    return cleaned;
  } catch {
    /* 继续尝试截取 */
  }
  const start = cleaned.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < cleaned.length; i += 1) {
    const ch = cleaned[i] as string;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return cleaned.slice(start, i + 1);
    }
  }
  return null;
}

/**
 * 为目标单词生成英文例句。
 * 要求模型返回 {"sentence": "...", "translation": "..."}，解析失败时退化为纯文本句子。
 */
export async function generateSentence(
  word: string,
  options: { meanings?: string; settings?: LLMSettings } = {},
): Promise<LLMResult<GeneratedSentence>> {
  const settings = options.settings ?? (await loadLLMSettings());
  const system =
    'You are an English teacher building vocabulary flashcards. ' +
    'Always answer with strict JSON, no markdown fences.';
  const user =
    `请为目标单词 "${word}" 生成一个适合记忆的英文例句。\n` +
    `已知释义：${options.meanings || '（未知）'}\n` +
    '要求：\n' +
    '1. 句子必须原样包含该单词，长度 8~25 词，难度 CET-4 左右；\n' +
    '2. 语境具体、容易联想到画面；\n' +
    '3. 严格输出 JSON：{"sentence": "英文句子", "translation": "中文翻译"}。';

  const result = await chat(
    [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    settings,
    { jsonMode: true },
  );
  if (!result.ok) return result;

  const json = extractJsonObject(result.data);
  if (json) {
    try {
      const parsed = JSON.parse(json) as { sentence?: string; translation?: string };
      if (parsed.sentence) {
        return {
          ok: true,
          data: {
            sentence: parsed.sentence.trim(),
            referenceTranslation: parsed.translation?.trim() || undefined,
            model: settings.model,
          },
        };
      }
    } catch {
      /* 落到纯文本兜底 */
    }
  }

  const plain = result.data.replace(/^"|"$/g, '').trim();
  if (!plain) return { ok: false, code: 'PARSE', message: '无法从模型输出中提取句子' };
  return { ok: true, data: { sentence: plain, model: settings.model } };
}

/**
 * 对用户给出的中文翻译打分。
 * 要求模型返回 {"score": 0-100, "comment": "...", "suggestion": "..."}。
 */
export async function gradeTranslation(input: {
  word: string;
  sentence: string;
  translation: string;
  settings?: LLMSettings;
}): Promise<LLMResult<Omit<GradedTranslation, 'passed' | 'quality'> & { passed: boolean; quality: ReviewQuality }>> {
  const settings = input.settings ?? (await loadLLMSettings());
  const system =
    'You are a strict but encouraging English-Chinese translation examiner. ' +
    'Always answer with strict JSON, no markdown fences.';
  const user =
    `英文原句：${input.sentence}\n` +
    `目标词：${input.word}\n` +
    `用户译文：${input.translation}\n` +
    '请按以下规则评分并严格输出 JSON：\n' +
    '1. score：0~100，考察目标词含义是否译准、整体语义是否忠实、中文是否通顺；\n' +
    '2. comment：一句中文点评，先肯定再指出问题；\n' +
    '3. suggestion：给出更贴切的参考译文。\n' +
    '输出格式：{"score": 数字, "comment": "字符串", "suggestion": "字符串"}';

  const result = await chat(
    [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    settings,
    { jsonMode: true, temperature: 0.2 },
  );
  if (!result.ok) return result;

  const json = extractJsonObject(result.data);
  if (!json) return { ok: false, code: 'PARSE', message: `模型未按 JSON 格式返回：${result.data.slice(0, 120)}` };

  try {
    const parsed = JSON.parse(json) as {
      score?: number | string;
      comment?: string;
      suggestion?: string;
    };
    const rawScore = typeof parsed.score === 'string' ? Number(parsed.score) : parsed.score;
    if (typeof rawScore !== 'number' || Number.isNaN(rawScore)) {
      return { ok: false, code: 'PARSE', message: '模型返回的 score 不是数字' };
    }
    const score = Math.max(0, Math.min(100, Math.round(rawScore)));
    const passed = score >= settings.passScore;
    return {
      ok: true,
      data: {
        score,
        passed,
        quality: scoreToQuality(score, passed),
        comment: parsed.comment?.trim() || '（模型未给出点评）',
        suggestion: parsed.suggestion?.trim() || undefined,
        model: settings.model,
      },
    };
  } catch {
    return { ok: false, code: 'PARSE', message: '无法解析模型返回的评分 JSON' };
  }
}

/**
 * 把 LLM 的百分制评分折算成 SM-2 的 0~5 评分。
 * 未达标：0~2（按差距给 2 / 1 / 0）；达标：3~5（60→3，75→4，88 以上→5）。
 */
export function scoreToQuality(score: number, passed: boolean): ReviewQuality {
  const clamp = (n: number) => Math.max(0, Math.min(5, Math.round(n))) as ReviewQuality;
  if (!passed) {
    if (score >= 45) return clamp(2);
    if (score >= 25) return clamp(1);
    return clamp(0);
  }
  if (score >= 88) return clamp(5);
  if (score >= 75) return clamp(4);
  return clamp(3);
}

/**
 * 让模型解释一个单词 / 词组 / 技术缩写，返回结构化释义。
 * 这是「本地词典查不到」时的兜底能力，结果会被写入 words 表长期复用。
 */
export interface ExplainedTerm {
  word: string;
  display: string;
  phonetic?: string;
  partOfSpeech: string;
  definition: string;
  example?: string;
  model: string;
}

export async function explainTerm(
  term: string,
  options: { settings?: LLMSettings } = {},
): Promise<LLMResult<ExplainedTerm>> {
  const settings = options.settings ?? (await loadLLMSettings());
  const isPhrase = /\s/.test(term.trim());
  const system =
    'You are a bilingual dictionary editor (English -> Simplified Chinese). ' +
    'Always answer with strict JSON, no markdown fences.';
  const user =
    `请解释这个${isPhrase ? '词组/术语' : '单词'}：${term.trim()}\n` +
    '要求：\n' +
    '1. partOfSpeech：词性或术语类型（如 n. / v. / abbr. / phrase）；\n' +
    '2. definition：中文释义，先给最核心的一个义项，专业术语请补一句背景说明，控制在 60 字内；\n' +
    '3. example：一个地道的英文例句，必须原样包含该词条；\n' +
    '4. phonetic：英式或美式音标（词组或缩写可留空字符串）。\n' +
    '输出格式：{"word": "词条原文", "partOfSpeech": "词性", "definition": "中文释义", "example": "英文例句", "phonetic": "音标"}';

  const result = await chat(
    [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    settings,
    { jsonMode: true, temperature: 0.3 },
  );
  if (!result.ok) return result;

  const json = extractJsonObject(result.data);
  if (!json) return { ok: false, code: 'PARSE', message: `模型未按 JSON 格式返回：${result.data.slice(0, 120)}` };

  try {
    const parsed = JSON.parse(json) as {
      word?: string;
      partOfSpeech?: string;
      definition?: string;
      example?: string;
      phonetic?: string;
    };
    const definition = parsed.definition?.trim();
    if (!definition) return { ok: false, code: 'PARSE', message: '模型没有给出 definition 字段' };
    const raw = term.trim();
    return {
      ok: true,
      data: {
        word: raw.toLowerCase(),
        display: parsed.word?.trim() || raw,
        phonetic: parsed.phonetic?.trim() || undefined,
        partOfSpeech: parsed.partOfSpeech?.trim() || (isPhrase ? 'phrase' : ''),
        definition,
        example: parsed.example?.trim() || undefined,
        model: settings.model,
      },
    };
  } catch {
    return { ok: false, code: 'PARSE', message: '无法解析模型返回的释义 JSON' };
  }
}

/** 连通性自检，供设置页「测试连接」按钮使用 */
export async function testConnection(settings?: LLMSettings): Promise<LLMResult<string>> {
  const resolved = settings ?? (await loadLLMSettings());
  const result = await chat(
    [
      { role: 'system', content: 'Reply with strict JSON only.' },
      { role: 'user', content: 'Return {"ok": true} and nothing else.' },
    ],
    resolved,
    { jsonMode: true, temperature: 0 },
  );
  return result.ok
    ? { ok: true, data: `连接正常 · 模型 ${resolved.model}` }
    : result;
}
