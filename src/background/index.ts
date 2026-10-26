import {
  BADGE_COLOR,
  CONTENT_SCRIPT_VERSION,
  DAILY_REMINDER_ALARM,
  MAX_PENDING_WORDS,
  STORAGE_KEY_DEBUG_CS,
  STORAGE_KEY_DUE_COUNT,
  STORAGE_KEY_PENDING_WORDS,
} from '../shared/constants';
import { env } from '../shared/env';
import type { PendingWord } from '../db/types';
import { countDueWords, saveCapturedWord } from './idbWriter';
import { isTermLike, normalizeTerm } from '../shared/term';

/**
 * MV3 Service Worker（V3）。
 *
 * 划词链路的目标：用户在网页上点一下气泡，单词就**直接进 IndexedDB**，
 * 不需要等用户打开弹窗。做法是这里用裸 IndexedDB 写入（见 ./idbWriter.ts），
 * 写失败（隐私模式 / 数据库被占用）时自动降级到「待收录队列」，由 Popup / Options 兜底归档。
 *
 * 不引用 Dexie：Service Worker 里不需要 ORM，省依赖也省包体。
 */

/** 计算下一次提醒的时间戳（今天或明天的 reminderHour 点） */
function nextReminderTime(hour: number = env.reminderHour): number {
  const now = new Date();
  const target = new Date(now);
  target.setHours(hour, 0, 0, 0);
  if (target.getTime() <= now.getTime()) target.setDate(target.getDate() + 1);
  return target.getTime();
}

/** 依据待复习数量刷新工具栏徽章（数量直接从 IndexedDB 统计） */
async function refreshBadge(): Promise<number> {
  try {
    const due = await countDueWords();
    await chrome.storage.local.set({ [STORAGE_KEY_DUE_COUNT]: due });
    await chrome.action.setBadgeText({ text: due > 0 ? (due > 99 ? '99+' : String(due)) : '' });
    await chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
    return due;
  } catch (error) {
    console.warn('[WordBuddy][SW] 统计到期数量失败，回退到缓存值', error);
    const items = await chrome.storage.local.get(STORAGE_KEY_DUE_COUNT);
    const due = Number(items?.[STORAGE_KEY_DUE_COUNT] ?? 0);
    await chrome.action.setBadgeText({ text: due > 0 ? (due > 99 ? '99+' : String(due)) : '' });
    await chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
    return due;
  }
}

/** 降级用：写入待收录队列（去重 + 长度上限保护） */
async function pushPending(item: PendingWord): Promise<number> {
  const items = await chrome.storage.local.get(STORAGE_KEY_PENDING_WORDS);
  const list: PendingWord[] = Array.isArray(items?.[STORAGE_KEY_PENDING_WORDS])
    ? (items[STORAGE_KEY_PENDING_WORDS] as PendingWord[])
    : [];

  if (list.some((x) => x.word === item.word)) return list.length;
  if (list.length >= MAX_PENDING_WORDS) return list.length;

  const next = [...list, item];
  await chrome.storage.local.set({ [STORAGE_KEY_PENDING_WORDS]: next });
  return next.length;
}

/** 把内置标签附加到划词结果上，便于在词库里回溯来源 */
const CAPTURE_TAGS = ['网页划词'];

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(DAILY_REMINDER_ALARM, {
    when: nextReminderTime(),
    periodInMinutes: 24 * 60,
  });
  void refreshBadge();
  console.log(`[WordBuddy][SW] 已安装 v${CONTENT_SCRIPT_VERSION}`);
});

chrome.runtime.onStartup.addListener(() => {
  void refreshBadge();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === DAILY_REMINDER_ALARM) void refreshBadge();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  /* -------------------- 网页划词：直接落库 -------------------- */
  if (message?.type === 'CAPTURE_SELECTION') {
    const raw = String(message.word ?? '').trim();
    const display = String(message.display ?? raw);
    const word = normalizeTerm(raw);

    if (!word || !isTermLike(word)) {
      console.warn('[WordBuddy][SW] 划词文本不符合词条特征，已忽略：', JSON.stringify(raw));
      sendResponse({ ok: false, saved: 'invalid', queued: 0 });
      return true;
    }

    void (async () => {
      // 1) 首选：Service Worker 里直接写 IndexedDB
      try {
        const result = await saveCapturedWord({
          word,
          display,
          tags: CAPTURE_TAGS,
          url: sender?.tab?.url,
          pageTitle: String(message.pageTitle ?? ''),
        });
        const due = await refreshBadge();
        console.log('[WordBuddy][SW] 划词已入库：', word, result.outcome, `due=${due}`);
        sendResponse({ ok: true, saved: result.outcome, id: result.id, queued: 0, due });
        return;
      } catch (error) {
        console.warn('[WordBuddy][SW] 直接写库失败，降级到待收录队列：', error);
      }

      // 2) 降级：暂存在 storage 队列，Popup / Options 打开时统一归档
      const queued = await pushPending({
        word,
        url: sender?.tab?.url,
        pageTitle: String(message.pageTitle ?? ''),
        capturedAt: Date.now(),
      });
      sendResponse({ ok: true, saved: 'queued', queued });
    })();
    return true;
  }

  /* -------------------- 自检 / 调试 -------------------- */
  if (message?.type === 'PING') {
    void (async () => {
      try {
        const due = await countDueWords();
        const items = await chrome.storage.local.get([
          STORAGE_KEY_PENDING_WORDS,
          STORAGE_KEY_DEBUG_CS,
        ]);
        const pending = items?.[STORAGE_KEY_PENDING_WORDS];
        sendResponse({
          ok: true,
          version: CONTENT_SCRIPT_VERSION,
          due,
          pending: Array.isArray(pending) ? pending.length : 0,
          debug: Boolean(items?.[STORAGE_KEY_DEBUG_CS]),
        });
      } catch (error) {
        sendResponse({ ok: false, message: error instanceof Error ? error.message : String(error) });
      }
    })();
    return true;
  }

  if (message?.type === 'SET_DEBUG') {
    void chrome.storage.local
      .set({ [STORAGE_KEY_DEBUG_CS]: Boolean(message.value) })
      .then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message?.type === 'SYNC_DUE_COUNT') {
    const due = Number(message.count ?? 0);
    void chrome.storage.local.set({ [STORAGE_KEY_DUE_COUNT]: due }).then(() => refreshBadge());
    sendResponse({ ok: true });
    return true;
  }

  if (message?.type === 'GET_DUE_COUNT') {
    void countDueWords()
      .catch(async () => {
        const items = await chrome.storage.local.get(STORAGE_KEY_DUE_COUNT);
        return Number(items?.[STORAGE_KEY_DUE_COUNT] ?? 0);
      })
      .then((count) => sendResponse({ count }));
    return true;
  }

  if (message?.type === 'GET_PENDING_COUNT') {
    void chrome.storage.local.get(STORAGE_KEY_PENDING_WORDS).then((items) => {
      const list = items?.[STORAGE_KEY_PENDING_WORDS];
      sendResponse({ count: Array.isArray(list) ? list.length : 0 });
    });
    return true;
  }

  return false;
});
