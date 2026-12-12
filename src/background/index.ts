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
import type { PendingWord, WordMeaning } from '../db/types';
import { countDueWords, saveCapturedWordWithDueCount } from './idbWriter';
import { isTermLike, normalizeTerm } from '../shared/term';
import { dictionaryService } from '../core/DictionaryService';

/**
 * MV3 Service Worker（V3）。
 *
 * 划词链路的目标：用户在网页上点一下气泡，单词就**带着释义直接进 IndexedDB**，
 * 不需要等用户打开弹窗，也不需要手动补释义。做法是：
 *   ① SW 里查一次离线词典（同一个 DictionaryService，惰性加载 + 内存缓存）；
 *   ② 用裸 IndexedDB 写入（见 ./idbWriter.ts）；
 *   ③ 写失败（隐私模式 / 数据库被占用）时降级到「待收录队列」，由 Popup / Options 兜底归档。
 *
 * 查词典永远是「尽力而为」：超时、失败、词典没命中都不影响入库，
 * 只是 meanings 为空，之后由 UI 侧 enrichMissingDefinitions() 再补一次。
 *
 * 不引用 Dexie：Service Worker 里不需要 ORM，省依赖也省包体。
 */

/**
 * 划词查词典的兜底超时。
 * SW 首次加载词典要 fetch + 解析几万行，但同一 SW 生命周期内只发生一次；
 * 设上限是为了不让一次划词把气泡卡成「点了没反应」。
 */
const CAPTURE_LOOKUP_TIMEOUT_MS = 5000;

/** 计算下一次提醒的时间戳（今天或明天的 reminderHour 点） */
function nextReminderTime(hour: number = env.reminderHour): number {
  const now = new Date();
  const target = new Date(now);
  target.setHours(hour, 0, 0, 0);
  if (target.getTime() <= now.getTime()) target.setDate(target.getDate() + 1);
  return target.getTime();
}

/** 把给定数量渲染到工具栏徽章 */
async function setBadge(due: number): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEY_DUE_COUNT]: due });
  await chrome.action.setBadgeText({ text: due > 0 ? (due > 99 ? '99+' : String(due)) : '' });
  await chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
}

/** 依据待复习数量刷新工具栏徽章（数量直接从 IndexedDB 统计） */
async function refreshBadge(): Promise<number> {
  try {
    const due = await countDueWords();
    await setBadge(due);
    return due;
  } catch (error) {
    console.warn('[WordBuddy][SW] 统计到期数量失败，回退到缓存值', error);
    const items = await chrome.storage.local.get(STORAGE_KEY_DUE_COUNT);
    const due = Number(items?.[STORAGE_KEY_DUE_COUNT] ?? 0);
    await setBadge(due);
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

interface CaptureDefinition {
  meanings: WordMeaning[];
  phonetic?: string;
  example?: string;
}

/**
 * 为划词查一次离线词典。
 * 只走本地：SW 不该在用户划词时发起外部请求（既慢又没授权），在线/AI 兜底交给 UI 侧。
 * 任何异常都吞掉返回 null —— 划词入库不能因为查词典失败而中断。
 */
async function lookupForCapture(word: string): Promise<CaptureDefinition | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const entry = await Promise.race([
      dictionaryService.lookup(word, { allowOnline: false }),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => {
          console.warn('[WordBuddy][SW] 划词查词典超时，先入库不释义：', word);
          resolve(null);
        }, CAPTURE_LOOKUP_TIMEOUT_MS);
      }),
    ]);
    if (!entry || entry.meanings.length === 0) return null;
    return {
      meanings: entry.meanings.slice(0, 3),
      ...(entry.phonetic ? { phonetic: entry.phonetic } : {}),
      ...(entry.example ? { example: entry.example } : {}),
    };
  } catch (error) {
    console.warn('[WordBuddy][SW] 划词查词典失败，降级为不释义入库：', error);
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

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
  // 只接受本扩展自己发出的消息：任何注入了 content script 的页面都能调 sendMessage，
  // 不校验 sender.id 等于把内部接口暴露给了网页（可被人改调试开关、刷待收录队列）。
  if (sender?.id && sender.id !== chrome.runtime.id) {
    console.warn('[WordBuddy][SW] 忽略来自非本扩展的消息：', sender.id);
    return false;
  }

  /* -------------------- 网页划词：查词典 + 直接落库 -------------------- */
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
      // 1) 先查一次离线词典（失败/超时都返回 null，不阻塞入库）
      const definition = await lookupForCapture(word);

      // 2) 首选：Service Worker 里直接写 IndexedDB（写库与徽章统计共用一次连接）
      try {
        const { save: result, due } = await saveCapturedWordWithDueCount({
          word,
          display,
          tags: CAPTURE_TAGS,
          ...(definition ?? {}),
        });
        await setBadge(due);
        console.log(
          '[WordBuddy][SW] 划词已入库：',
          word,
          result.outcome,
          result.withDefinition ? '（含释义）' : '（无释义，待 UI 补齐）',
          `due=${due}`,
        );
        sendResponse({
          ok: true,
          saved: result.outcome,
          id: result.id,
          queued: 0,
          due,
          withDefinition: Boolean(result.withDefinition),
        });
        return;
      } catch (error) {
        console.warn('[WordBuddy][SW] 直接写库失败，降级到待收录队列：', error);
      }

      // 3) 降级：暂存在 storage 队列，Popup / Options 打开时统一归档
      //    注意这里不再附带 url / pageTitle —— 划词只收录词条本身，不留浏览痕迹。
      const queued = await pushPending({ word, capturedAt: Date.now() });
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
    // refreshBadge 会直接从库里重算并写回 storage，所以这里不再接收外部传入的 count
    // —— 早先版本先写传入值再被重算覆盖，等于多一次 I/O 还没有任何效果。
    void refreshBadge().then((due) => sendResponse({ ok: true, due }));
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
