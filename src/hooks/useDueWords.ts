import { useEffect, useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Word } from '../db/types';
import { getTodayReviewQueue } from '../core/ReviewService';
import { countDue } from '../db/wordRepo';
import { toDateKey } from '../shared/date';
import { syncDueCount } from '../shared/chrome';

/**
 * 复习触发器：查询 nextReviewDate <= today 的单词数量。
 * 依托 Dexie 的 liveQuery，数据变化会自动重渲染，无需手动刷新。
 */
export interface UseDueWordsResult {
  today: string;
  /** 到期单词列表。仅当 withWords=true 时才有内容 */
  words: Word[];
  count: number;
  loading: boolean;
}

export interface UseDueWordsOptions {
  /**
   * 是否需要到期单词列表，默认 **false**。
   *
   * Popup 只需要徽章上的数字，但早期版本无论如何都会 getTodayReviewQueue()
   * 把**全部到期单词对象**拉出来（无 limit → 全表 toArray + 反序列化），
   * 而且 liveQuery 在任何一次写库后都会重跑一次。词库上万条时这是明显的浪费。
   */
  withWords?: boolean;
  limit?: number;
}

export function useDueWords(options: UseDueWordsOptions = {}): UseDueWordsResult {
  const { withWords = false, limit } = options;
  const today = useMemo(() => toDateKey(), []);

  const words = useLiveQuery(
    () => (withWords ? getTodayReviewQueue(limit) : Promise.resolve<Word[]>([])),
    [withWords, limit],
  );
  // 数量走 nextReviewDate 索引的 count()，代价远小于拉全量对象
  const count = useLiveQuery(() => countDue(today), [today]);

  // 数量变化即同步给 Service Worker 刷新徽章
  useEffect(() => {
    if (count == null) return;
    syncDueCount(count);
  }, [count]);

  return {
    today,
    words: words ?? [],
    count: count ?? 0,
    loading: count === undefined,
  };
}
