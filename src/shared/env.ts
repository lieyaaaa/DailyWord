import { DEFAULT_REMINDER_HOUR } from './constants';

/**
 * 环境变量统一入口。
 *
 * 约定：
 *  - 只有这里允许读 import.meta.env，其余模块一律 import { env }；
 *  - 每个变量都有安全默认值，缺失或非法时静默回退，插件永远能跑起来；
 *  - 值在构建时静态注入，运行时不可变；
 *  - 用 safeMeta() 兜一层：在纯 Node（单元测试、脚本）里 import.meta.env 不存在也不会崩。
 */

type MetaEnv = Record<string, string | undefined>;

/**
 * 读取 import.meta.env，非 Vite 环境下返回空对象。
 * 注意不要直接写 `META.X`——那样在没有 Vite 注入时会是 undefined.X，直接抛 TypeError。
 */
function safeMeta(): MetaEnv {
  const meta = import.meta as ImportMeta & { env?: MetaEnv };
  return meta?.env ?? {};
}

const META = safeMeta();

function asString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback;
}

function asNumber(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null || value === '') return fallback;
  return value === true || value === 'true' || value === '1';
}

export const env = {
  /** 在线词典 API 模板 */
  dictEndpoint: asString(
    META.VITE_DICT_API_ENDPOINT,
    'https://api.dictionaryapi.dev/api/v2/entries/en/{word}',
  ),
  /** 是否默认允许联网降级查词 */
  enableOnlineDict: asBoolean(META.VITE_ENABLE_ONLINE_DICT, false),
  /** 在线请求超时（毫秒） */
  dictTimeoutMs: asNumber(META.VITE_DICT_TIMEOUT_MS, 4000),
  /** 每日提醒时间（24 小时制） */
  reminderHour: asNumber(META.VITE_REMINDER_HOUR, DEFAULT_REMINDER_HOUR),
  /** 备份提醒的单词数量阈值 */
  backupThreshold: asNumber(META.VITE_BACKUP_THRESHOLD, 5000),
  /** 备份提醒的间隔天数 */
  backupRemindDays: asNumber(META.VITE_BACKUP_REMIND_DAYS, 7),
  /** 调试开关 */
  debug: asBoolean(META.VITE_DEBUG, false),

  /* ---------- LLM（造句人机协同） ---------- */
  /** 服务商：zhipu（智谱，免费 GLM-4-Flash）/ openrouter / custom */
  llmProvider: (asString(META.VITE_LLM_PROVIDER, 'zhipu').toLowerCase() ||
    'zhipu') as 'zhipu' | 'openrouter' | 'custom',
  /** 智谱 API Key（也可在插件「设置」页运行时填写，优先级更高） */
  zhipuApiKey: asString(META.VITE_ZHIPU_API_KEY, ''),
  /** OpenRouter API Key */
  openrouterApiKey: asString(META.VITE_OPENROUTER_API_KEY, ''),
  /** 模型名称 */
  llmModel: asString(META.VITE_LLM_MODEL, ''),
  /** 自建 OpenAI 兼容服务的 Base URL（provider=custom 时使用） */
  llmBaseUrl: asString(META.VITE_LLM_BASE_URL, ''),
  /** LLM 请求超时（毫秒） */
  llmTimeoutMs: asNumber(META.VITE_LLM_TIMEOUT_MS, 25000),
  /** LLM 评分达到该分数（0~100）才判定掌握 */
  llmPassScore: asNumber(META.VITE_LLM_PASS_SCORE, 60),
} as const;

export type AppEnv = typeof env;
