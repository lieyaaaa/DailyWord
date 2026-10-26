import { useEffect, useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { Word } from '../db/types';
import { getTodayReviewQueue } from '../core/ReviewService';
import { countDue } from '../db/wordRepo';
import { toDateKey } from '../shared/date';
import { syncDueCount } from '../shared/chrome';

/**
 * 复习触发器：查询 nextReviewDate <= today 的单词。
 * 依托 Dexie 的 liveQuery，数据变化会自动重渲染，无需手动刷新。
 */
export interface UseDueWordsResult {
  today: string;
  words: Word[];
  count: number;
  loading: boolean;
}

export function useDueWords(limit?: number): UseDueWordsResult {
  const today = useMemo(() => toDateKey(), []);
  const words = useLiveQuery(() => getTodayReviewQueue(limit), [limit]);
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
    loading: words === undefined,
  };
}
