import Dexie, { type Table } from 'dexie';
import type { ReviewLog, Word } from './types';

export const DB_NAME = 'word-buddy';

/**
 * Dexie Schema（版本 1）
 *
 * words
 *  ++id              自增主键
 *  word              普通索引：按词条精确查询 / 排序
 *  dateTag           普通索引：日期词本检索（WHERE dateTag = 'YYYY-MM-DD'）
 *  *tags             多值索引（multiEntry）：自定义词本检索，一个词可属于多个词本
 *  nextReviewDate    普通索引：复习触发器（WHERE nextReviewDate <= today）
 *  [word+dateTag]    复合索引：同一天录入同一个词时的去重判定
 *  updatedAt         普通索引：增量同步 / 排序
 *  lapses            普通索引：易错词排行
 *
 * reviewLogs
 *  ++id              自增主键
 *  wordId            普通索引：按单词拉取复习历史
 *  reviewedAt        普通索引：按时间排序 / 区间统计
 *  [wordId+reviewedAt] 复合索引：某单词的时间序列
 */
export const SCHEMA_V1 = {
  words:
    '++id, word, dateTag, *tags, nextReviewDate, [word+dateTag], updatedAt, lapses',
  reviewLogs: '++id, wordId, reviewedAt, [wordId+reviewedAt]',
} as const;

export class WordBuddyDB extends Dexie {
  words!: Table<Word, number>;
  reviewLogs!: Table<ReviewLog, number>;

  constructor(name: string = DB_NAME) {
    super(name);
    this.version(1).stores(SCHEMA_V1);

    // 后续版本示例（保持升级链完整，不要修改已发布的 version）：
    // this.version(2).stores({ words: SCHEMA_V1.words + ', pronunciation' })
    //   .upgrade((tx) => tx.table('words').toCollection().modify((w) => { ... }));
  }
}

/** 全局单例；单元测试中可自行 new WordBuddyDB(`test-${Date.now()}`) 隔离 */
export const db = new WordBuddyDB();

/** 打开失败兜底：IndexedDB 被禁用（隐私模式）时给出可读错误 */
export async function assertDbReady(): Promise<void> {
  if (!db.isOpen()) await db.open();
}

export type { ReviewLog, Word };
