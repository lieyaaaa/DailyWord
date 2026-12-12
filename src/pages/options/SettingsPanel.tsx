import { useEffect, useState } from 'react';
import {
  hostOriginsFor,
  loadLLMSettings,
  saveLLMSettings,
  testConnection,
  type LLMProvider,
  type LLMSettings,
} from '../../core/LLMService';
import { dictionaryService, type DictionaryStats } from '../../core/DictionaryService';
import { ensureHostPermissions, getChrome } from '../../shared/chrome';
import { STORAGE_KEY_DEBUG_CS } from '../../shared/constants';
import { env } from '../../shared/env';

/**
 * 设置面板：LLM 服务商与密钥、离线词典装载状态、网络权限授权。
 *
 * API Key 优先保存在 chrome.storage.local（运行时可改、不进构建产物），
 * 未填写时回退到构建期环境变量 VITE_ZHIPU_API_KEY / VITE_OPENROUTER_API_KEY。
 */
export function SettingsPanel() {
  const [settings, setSettings] = useState<LLMSettings>();
  const [status, setStatus] = useState('');
  const [testing, setTesting] = useState(false);
  const [dictStats, setDictStats] = useState<DictionaryStats>({
    loaded: false,
    size: 0,
    sources: [],
    skipped: [],
  });
  const [debugCS, setDebugCS] = useState(false);
  const [ping, setPing] = useState('');

  useEffect(() => {
    void loadLLMSettings().then(setSettings);
    setDictStats(dictionaryService.getStats());
    const storage = getChrome()?.storage?.local;
    if (storage) {
      storage.get(STORAGE_KEY_DEBUG_CS, (items: Record<string, unknown>) => {
        setDebugCS(Boolean(items?.[STORAGE_KEY_DEBUG_CS]));
      });
    }
  }, []);

  /** 开关「划词调试日志」，Content Script 下次注入时生效 */
  const onToggleDebug = async () => {
    const next = !debugCS;
    setDebugCS(next);
    const storage = getChrome()?.storage?.local;
    if (storage) await storage.set({ [STORAGE_KEY_DEBUG_CS]: next });
    setPing(next ? '已开启：刷新目标网页后，控制台会打印每一步划词日志' : '已关闭');
  };

  /** Ping 后台 Service Worker，验证消息通道是否通畅 */
  const onPing = async () => {
    const runtime = getChrome()?.runtime;
    if (!runtime?.sendMessage) {
      setPing('当前不在插件环境中（本地 dev 模式不支持该自检）');
      return;
    }
    try {
      const res = (await runtime.sendMessage({ type: 'PING' })) as
        | { ok: boolean; version?: string; due?: number; pending?: number; message?: string }
        | undefined;
      setPing(
        res?.ok
          ? `后台在线 · v${res.version} · 到期 ${res.due} 个 · 待收录队列 ${res.pending} 条`
          : `后台未响应：${res?.message ?? '未知原因'}`,
      );
    } catch (error) {
      setPing(`后台未响应：${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const patch = (next: Partial<LLMSettings>) => {
    setSettings((cur) => (cur ? { ...cur, ...next } : cur));
  };

  const onSave = async () => {
    if (!settings) return;
    await saveLLMSettings(settings);
    setStatus('已保存（密钥存放在浏览器本地，不会写入构建产物）');
  };

  const onGrant = async () => {
    if (!settings) return;
    const origins = hostOriginsFor(settings.provider, settings.baseUrl);
    const ok = await ensureHostPermissions(origins);
    setStatus(ok ? `已授权：${origins.join('、')}` : '授权被拒绝或当前不在插件环境中');
  };

  const onTest = async () => {
    if (!settings) return;
    setTesting(true);
    setStatus('测试中…');
    const saved = await saveLLMSettings(settings);
    const result = await testConnection(saved);
    setStatus(result.ok ? `✅ ${result.data}` : `❌ ${result.message}`);
    setTesting(false);
  };

  const reloadDict = async () => {
    dictionaryService.reset();
    await dictionaryService.lookup('word'); // 触发惰性加载
    setDictStats(dictionaryService.getStats());
  };

  if (!settings) return <p className="p-6 text-sm text-slate-400">加载中…</p>;

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-6">
      <section className="wb-card">
        <h3 className="text-sm font-semibold">LLM 造句（人机协同）</h3>
        <p className="mt-1 text-xs text-slate-500">
          用于生成例句并为你的中文翻译评分。智谱 GLM-4-Flash 目前免费：
          <span className="mx-1">https://open.bigmodel.cn</span>
          控制台领取 API Key。
        </p>

        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs text-slate-500">服务商</label>
            <select
              className="wb-input"
              value={settings.provider}
              onChange={(e) => {
                const provider = e.target.value as LLMProvider;
                const preset =
                  provider === 'zhipu'
                    ? { model: 'glm-4-flash', baseUrl: 'https://open.bigmodel.cn/api/paas/v4' }
                    : provider === 'openrouter'
                      ? { model: 'meta-llama/llama-3.3-70b-instruct:free', baseUrl: 'https://openrouter.ai/api/v1' }
                      : { model: '', baseUrl: '' };
                patch({
                  provider,
                  ...preset,
                  apiKey: provider === 'zhipu' ? env.zhipuApiKey : provider === 'openrouter' ? env.openrouterApiKey : '',
                });
              }}
            >
              <option value="zhipu">智谱 GLM（推荐，免费 Flash）</option>
              <option value="openrouter">OpenRouter（免费模型）</option>
              <option value="custom">自建 OpenAI 兼容服务</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">模型</label>
            <input className="wb-input" value={settings.model} onChange={(e) => patch({ model: e.target.value })} />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs text-slate-500">API Key</label>
            <input
              className="wb-input"
              type="password"
              placeholder="留空则使用 .env 中配置的密钥"
              value={settings.apiKey}
              onChange={(e) => patch({ apiKey: e.target.value.trim() })}
            />
          </div>
          {settings.provider === 'custom' ? (
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs text-slate-500">Base URL</label>
              <input
                className="wb-input"
                placeholder="https://your-proxy.example.com/v1"
                value={settings.baseUrl}
                onChange={(e) => patch({ baseUrl: e.target.value.trim() })}
              />
            </div>
          ) : null}
          <div>
            <label className="mb-1 block text-xs text-slate-500">分数线（0~100）</label>
            <input
              className="wb-input"
              type="number"
              min={0}
              max={100}
              value={settings.passScore}
              onChange={(e) => patch({ passScore: Number(e.target.value) || 60 })}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">超时（毫秒）</label>
            <input
              className="wb-input"
              type="number"
              min={3000}
              step={1000}
              value={settings.timeoutMs}
              onChange={(e) => patch({ timeoutMs: Number(e.target.value) || 25000 })}
            />
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="wb-btn-primary" onClick={() => void onSave()}>
            保存
          </button>
          <button type="button" className="wb-btn-ghost" onClick={() => void onGrant()}>
            授权网络访问
          </button>
          <button type="button" className="wb-btn-ghost" onClick={() => void onTest()} disabled={testing}>
            {testing ? '测试中…' : '测试连接'}
          </button>
        </div>

        {status ? <p className="mt-2 text-xs text-slate-500">{status}</p> : null}
      </section>

      <section className="wb-card">
        <h3 className="text-sm font-semibold">离线词典</h3>
        <dl className="mt-2 grid gap-2 text-xs text-slate-600 sm:grid-cols-3">
          <div className="rounded-lg bg-slate-50 px-3 py-2">
            <dt className="text-slate-400">已装载词条</dt>
            <dd className="text-base font-semibold">{dictStats.size || '未加载'}</dd>
          </div>
          <div className="sm:col-span-2 rounded-lg bg-slate-50 px-3 py-2">
            <dt className="text-slate-400">数据源</dt>
            <dd className="truncate">{dictStats.sources.join('、') || '尚未触发加载'}</dd>
          </div>
        </dl>
        {dictStats.skipped.length > 0 ? (
          <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2">
            <p className="text-xs font-medium text-amber-800">以下数据源未生效：</p>
            <ul className="mt-1 space-y-1 text-xs text-amber-700">
              {dictStats.skipped.map((item) => (
                <li key={item.source}>
                  <code>{item.source}</code> — {item.reason}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <p className="mt-2 text-xs text-slate-400">
          内置 AI 术语表（112 条）+ ECDict 精简版；接入完整 ECDict 请执行{' '}
          <code>python scripts/build-dict.py --topn 30000</code>，详见 dict/README.md。
        </p>
        <button type="button" className="wb-btn-ghost mt-2" onClick={() => void reloadDict()}>
          重新加载词典
        </button>
      </section>

      <section className="wb-card">
        <h3 className="text-sm font-semibold">网页划词自检</h3>
        <p className="mt-1 text-xs text-slate-500">
          划词没反应时，先用这里定位问题：Ping 检查「页面 → 后台」是否通畅；
          打开调试日志后，目标网页的控制台会打印每一次选区判定与发送结果。
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" className="wb-btn-primary" onClick={() => void onPing()}>
            Ping 后台
          </button>
          <button type="button" className="wb-btn-ghost" onClick={() => void onToggleDebug()}>
            {debugCS ? '关闭划词调试日志' : '打开划词调试日志'}
          </button>
        </div>
        {ping ? <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">{ping}</p> : null}
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-xs text-slate-500">
          <li>改完设置后，务必回到 chrome://extensions 点一下「重新加载」。</li>
          <li>目标网页必须手动刷新（已打开的标签页不会自动注入新脚本）。</li>
          <li>网页控制台若看不到「划词功能已就绪」，说明脚本没注入——检查加载的是否是 dist 目录。</li>
          <li>看不到按钮但日志有「不像单词/词组」，说明选区含空格以外字符或超过 6 个词。</li>
        </ol>
      </section>
    </div>
  );
}

export default SettingsPanel;
