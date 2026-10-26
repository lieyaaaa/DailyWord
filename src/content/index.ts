/**
 * Content Script：网页划词 -> 加入 WordBuddy（V3，完整重写版）。
 *
 * 隐私约束（务必遵守）：
 *  1. 只在用户真实产生的 mouseup / keyup 事件里读取 window.getSelection()；
 *  2. 不遍历 DOM、不监听键盘输入内容、不做定时轮询、不后台抓取任何页面数据；
 *  3. 只有文本符合「单词 / 英文词组」特征时才出现气泡；
 *  4. 只有用户点击气泡（或按 Alt+Q）才把这一个词条发给后台。
 *
 * 打包方式：src/content/index.ts -> vite.config.content.ts（IIFE）
 * 因为 MV3 的 content_scripts 不支持 ES Module。
 *
 * 排障提示：本文件每一步都有 console 日志（前缀 [WordBuddy]），
 * 详细日志由 chrome.storage.local 里的 wbDebugContentScript 控制，
 * 可在「设置」页一键打开。详见 docs/debug-content-script.md。
 */

import { cleanSelection, isTermLike } from '../shared/term';
import { STORAGE_KEY_DEBUG_CS } from '../shared/constants';

const VERSION = '3.0.0';
const BUBBLE_ID = 'word-buddy-bubble';
const STYLE_ID = 'word-buddy-bubble-style';
const FEEDBACK_MS = 2600;

/** 是否输出详细日志（由 storage 开关控制） */
let debug = false;

function log(...args: unknown[]): void {
  console.log(`[WordBuddy][${VERSION}]`, ...args);
}
function logDebug(...args: unknown[]): void {
  if (debug) console.log(`[WordBuddy][${VERSION}]`, ...args);
}
function warn(...args: unknown[]): void {
  console.warn(`[WordBuddy][${VERSION}]`, ...args);
}

/** 读取调试开关（storage 不可用时静默忽略） */
function loadDebugFlag(): void {
  try {
    chrome.storage.local.get(STORAGE_KEY_DEBUG_CS, (items: Record<string, unknown>) => {
      debug = Boolean(items?.[STORAGE_KEY_DEBUG_CS]);
      if (debug) log('调试日志已开启');
    });
  } catch (error) {
    logDebug('读取调试开关失败', error);
  }
}

/* ------------------------------------------------------------------ */
/*                              样式                                   */
/* ------------------------------------------------------------------ */

const BUBBLE_STYLE = `
#${BUBBLE_ID} {
  position: fixed;
  z-index: 2147483647;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 5px 6px 5px 10px;
  border-radius: 10px;
  background: #ffffff;
  color: #2546ae;
  font: 500 13px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.22);
  border: 1px solid rgba(59, 108, 246, 0.35);
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
}
#${BUBBLE_ID} button {
  all: unset;
  cursor: pointer;
  padding: 3px 6px;
  border-radius: 6px;
  font: inherit;
  color: #2546ae;
}
#${BUBBLE_ID} button[data-act='add'] { background: #eef4ff; font-weight: 600; }
#${BUBBLE_ID} button[data-act='add']:hover { background: #dbe7ff; }
#${BUBBLE_ID} button[data-act='close'] { color: #94a3b8; padding: 3px 4px; }
#${BUBBLE_ID} button[data-act='close']:hover { color: #64748b; background: #f1f5f9; }
#${BUBBLE_ID}[data-state='done'] button[data-act='add'] { background: #dcfce7; color: #15803d; }
#${BUBBLE_ID}[data-state='error'] button[data-act='add'] { background: #fee2e2; color: #b91c1c; }
`;

/* ------------------------------------------------------------------ */
/*                        选中文本 -> 词条判定                          */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/*                              气泡 UI                                */
/* ------------------------------------------------------------------ */

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = BUBBLE_STYLE;
  (document.head ?? document.documentElement).appendChild(style);
}

function getBubble(): HTMLDivElement | null {
  return document.getElementById(BUBBLE_ID) as HTMLDivElement | null;
}

/** 宿主容器兜底：某些页面 document.body 尚未就绪或不存时挂到 html 上 */
function host(): HTMLElement {
  return document.body ?? document.documentElement;
}

function ensureBubble(): HTMLDivElement {
  ensureStyle();
  const existing = getBubble();
  if (existing && existing.isConnected) return existing;

  if (existing && !existing.isConnected) existing.remove();

  const bubble = document.createElement('div');
  bubble.id = BUBBLE_ID;
  bubble.innerHTML =
    '<button type="button" data-act="add">＋ 添加到 WordBuddy</button>' +
    '<button type="button" data-act="close" title="关闭">✕</button>';
  // 阻止 mousedown 清空选区，否则点击时会拿不到用户选中的词
  bubble.addEventListener('mousedown', (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  bubble.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const target = event.target as HTMLElement | null;
    const act = target?.dataset?.act;
    if (act === 'close') {
      hideBubble();
      return;
    }
    if (act === 'add') {
      const word = bubble.dataset.word ?? '';
      void capture(word, bubble);
    }
  });
  host().appendChild(bubble);
  return bubble;
}

function hideBubble(): void {
  const bubble = getBubble();
  if (bubble) bubble.remove();
}

/** 用 fixed 定位跟随视口：不受页面滚动容器 / transform 影响 */
function positionBubble(bubble: HTMLDivElement, rect: DOMRect): void {
  const width = bubble.offsetWidth;
  const height = bubble.offsetHeight;
  let top = rect.bottom + 8;
  if (top + height > window.innerHeight - 8) top = rect.top - height - 8;
  if (top < 8) top = Math.min(rect.bottom + 8, window.innerHeight - height - 8);
  const left = Math.max(
    8,
    Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 8),
  );
  bubble.style.top = `${Math.max(8, top)}px`;
  bubble.style.left = `${Math.max(8, left)}px`;
}

function showBubble(text: string, rect: DOMRect): void {
  const bubble = ensureBubble();
  bubble.dataset.state = 'idle';
  bubble.dataset.word = text;
  const addButton = bubble.querySelector<HTMLButtonElement>("button[data-act='add']");
  if (addButton) addButton.textContent = '＋ 添加到 WordBuddy';
  host().appendChild(bubble); // 幂等：已在 DOM 中则只是移动位置
  positionBubble(bubble, rect);
  logDebug('气泡已显示', JSON.stringify(text));
}

function feedback(bubble: HTMLDivElement | null, ok: boolean, message: string): void {
  const el = bubble ?? getBubble();
  if (!el) return;
  el.dataset.state = ok ? 'done' : 'error';
  const addButton = el.querySelector<HTMLButtonElement>("button[data-act='add']");
  if (addButton) addButton.textContent = message;
  window.setTimeout(hideBubble, FEEDBACK_MS);
}

/* ------------------------------------------------------------------ */
/*                          发送到 Background                          */
/* ------------------------------------------------------------------ */

function extensionAlive(): boolean {
  try {
    return Boolean(chrome?.runtime?.id);
  } catch {
    return false;
  }
}

/** 点击气泡：只发送用户选中的这一个词条 */
async function capture(rawWord: string, bubble: HTMLDivElement | null): Promise<void> {
  const display = rawWord.trim();
  const word = display.toLowerCase();
  logDebug('准备发送划词', JSON.stringify(display));

  if (!word) {
    feedback(bubble, false, '✖ 没有内容');
    return;
  }
  if (!extensionAlive()) {
    warn('扩展已失效（可能刚被重新加载），请刷新本页面再试');
    feedback(bubble, false, '✖ 请刷新本页面');
    return;
  }

  try {
    const response = (await chrome.runtime.sendMessage({
      type: 'CAPTURE_SELECTION',
      word,
      display,
      url: location.href,
      pageTitle: document.title,
    })) as { ok?: boolean; saved?: string; id?: number } | undefined;

    if (!response?.ok) {
      warn('后台拒绝了本次收录', response);
      feedback(bubble, false, '✖ 不符合词条格式');
      return;
    }
    if (response.saved === 'queued') {
      feedback(bubble, true, '✔ 已加入待收录队列');
      log('已加入待收录队列（打开插件弹窗后入库）', display);
      return;
    }
    if (response.saved === 'skipped') {
      feedback(bubble, true, '✔ 今天已收录过');
      return;
    }
    feedback(bubble, true, '✔ 已保存到 WordBuddy');
    log('划词已入库', display, response.saved ?? '', response.id ?? '');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    warn('发送到后台失败', message);
    if (/Extension context invalidated/i.test(message)) {
      feedback(bubble, false, '✖ 请刷新本页面');
    } else {
      feedback(bubble, false, '✖ 发送失败，请重试');
    }
  }
}

/* ------------------------------------------------------------------ */
/*                              事件监听                               */
/* ------------------------------------------------------------------ */

/** 读取当前选区，符合条件就显示气泡 */
function handleSelection(force = false): void {
  let selection: Selection | null = null;
  try {
    selection = window.getSelection();
  } catch (error) {
    logDebug('读取选区失败', error);
    return;
  }
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
    logDebug('选区为空，隐藏气泡', force ? '(force)' : '');
    hideBubble();
    return;
  }

  const raw = selection.toString();
  const term = cleanSelection(raw);
  const rect = selection.getRangeAt(0).getBoundingClientRect();

  if (!rect || (rect.width === 0 && rect.height === 0)) {
    logDebug('选区无面积，忽略');
    return;
  }
  if (!isTermLike(term)) {
    logDebug('文本不像单词/词组，忽略：', JSON.stringify(term.slice(0, 40)));
    hideBubble();
    return;
  }

  showBubble(term, rect);
}

document.addEventListener(
  'mouseup',
  () => {
    // 等浏览器完成选区更新（Chrome 在 mouseup 之后才最终 Selection）
    window.setTimeout(() => handleSelection(), 10);
  },
  { passive: true },
);

// 键盘扩展选择（Shift + 方向键 / Ctrl+A 之类）之后也要能出气泡
document.addEventListener(
  'keyup',
  (event) => {
    if (event.key === 'Escape') {
      hideBubble();
      return;
    }
    const hasModifier = event.shiftKey || event.ctrlKey || event.metaKey;
    if (hasModifier || event.key.startsWith('Arrow')) {
      window.setTimeout(() => handleSelection(true), 10);
    }
  },
  { passive: true },
);

// Alt + Q：直接收录当前选区（气泡点击不便时的兜底入口）
document.addEventListener(
  'keydown',
  (event) => {
    if (!event.altKey || (event.key !== 'q' && event.key !== 'Q')) return;
    const selection = window.getSelection();
    const term = cleanSelection(selection?.toString() ?? '');
    if (!isTermLike(term)) {
      warn('Alt+Q：当前选区不是有效的单词/词组', JSON.stringify(term.slice(0, 40)));
      return;
    }
    void capture(term, null);
  },
  { passive: true },
);

// 点页面其它地方、滚动、缩放都让气泡消失
document.addEventListener('mousedown', (event) => {
  const bubble = getBubble();
  if (bubble && bubble.contains(event.target as Node)) return;
  hideBubble();
}, { passive: true });

window.addEventListener('scroll', hideBubble, { passive: true, capture: true });
window.addEventListener('resize', hideBubble, { passive: true });

/* ------------------------------------------------------------------ */
/*                              启动                                   */
/* ------------------------------------------------------------------ */

function boot(): void {
  loadDebugFlag();
  log('划词功能已就绪：选中英文单词或词组后松开鼠标即可');
  logDebug('当前页面', location.href);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}

export {};
