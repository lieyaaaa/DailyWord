/** 全局常量：集中管理，避免魔法字符串散落各处 */

/** 每日复习提醒的 alarm 名称 */
export const DAILY_REMINDER_ALARM = 'word-buddy-daily-reminder';

/** 每日提醒的默认时间（24 小时制） */
export const DEFAULT_REMINDER_HOUR = 20;

/** chrome.storage.local 中缓存待复习数量的 key */
export const STORAGE_KEY_DUE_COUNT = 'dueCount';

/** chrome.storage.local 中上次备份时间的 key */
export const STORAGE_KEY_LAST_BACKUP = 'lastBackupAt';

/** chrome.storage.local 中是否允许在线查词的 key */
export const STORAGE_KEY_ONLINE_DICT = 'onlineDictEnabled';

/** chrome.storage.local 中「网页划词待收录队列」的 key */
export const STORAGE_KEY_PENDING_WORDS = 'pendingWords';

/** 网页划词队列长度上限，防止 storage 无限增长 */
export const MAX_PENDING_WORDS = 200;

/** 徽章背景色 */
export const BADGE_COLOR = '#e0483d';

/** chrome.storage.local 中「划词 Content Script 调试日志」开关的 key */
export const STORAGE_KEY_DEBUG_CS = 'wbDebugContentScript';

/** Content Script 版本，用于排查「页面里跑的是不是最新代码」 */
export const CONTENT_SCRIPT_VERSION = '3.0.0';

/** Popup 宽度（配合样式使用） */
export const POPUP_WIDTH = 400;
