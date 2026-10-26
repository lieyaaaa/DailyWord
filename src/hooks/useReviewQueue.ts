import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReviewFilter, ReviewSessionLabel, Word } from '../db/types';
import { buildQueue, countQueue, countDue } from '../db/wordRepo';
import { toDateKey } from '../shared/date';

/**
 * 复习队列 hook（V3：显式会话 Session）。
 *
 * 历史问题复盘，避免重犯：
 *  1. 初版直接拿 liveQuery 的 due 列表配 index 步进——每复习一词就把 nextReviewDate
 *     推到未来，liveQuery 立刻重算，数组收缩重排，队列还没走完就跳「已完成」。
 *  2. 二版改成了快照，但来源仍然只有「到期词」一种，用户在词库里勾选了多个词也无从复习，
 *     表现出来同样是「只复习了一个就完成了」。
 *
 * 现在的规则（请严格遵守）：
 *  - 一次会话 = 一次 buildQueue 快照，放进 state 后**再也不重算**；
 *  - 只按 position 步进，「已完成」的唯一条件是 position >= queue.length；
 *  - 会话来源有三种：due（默认）/ selection（词库勾选）/ book（多词本联合）；
 *  - restart() 用同一份 filter 重新开一轮，支持「复习完这批再复习一遍」。
 */
export interface UseReviewQueueResult {
  loading: boolean;
  /** 本次会话的复习队列快照（不会中途变化） */
  queue: Word[];
  /** 当前正在复习的单词 */
  current?: Word;
  /** 当前指针（0 起） */
  position: number;
  total: number;
  /** 队列中还剩多少（不含已完成） */
  remaining: number;
  /** 队列是否已走完 */
  finished: boolean;
  /** 库中目前的到期数量（用于判断是否还有下一轮） */
  dueCount: number;
  /** 当前会话的筛选条件 */
  filter: ReviewFilter;
  /** 当前会话的标题说明 */
  label: ReviewSessionLabel;
  /** 开一轮新会话（复习完当然也可以用它重开同一批） */
  start: (filter: ReviewFilter, title?: string) => Promise<void>;
  /** 用词库勾选的 id 直接开一轮（不受到期限制） */
  startSelection: (wordIds: number[], title?: string) => Promise<void>;
  /** 用同一份 filter 重新开一轮 */
  restart: () => Promise<void>;
  /** 完成一个，指针前进 */
  advance: () => void;
  /** 跳过当前单词（不计入 SM-2，指针前进） */
  skip: () => void;
  /** 手动刷新到期数量 */
  refreshDueCount: () => Promise<void>;
}

export const DEFAULT_REVIEW_FILTER: ReviewFilter = {
  scope: 'due',
  dateTags: [],
  tags: [],
  wordIds: [],
  dueOnly: true,
};

/** 默认队列长度上限，避免一次会话塞入过多单词 */
const DEFAULT_LIMIT = 200;

function buildLabel(filter: ReviewFilter, title?: string): ReviewSessionLabel {
  if (title) return { scope: filter.scope, title, detail: `${filter.wordIds.length} 个单词` };

  if (filter.scope === 'selection') {
    return { scope: 'selection', title: '自选单词', detail: `已勾选 ${filter.wordIds.length} 个` };
  }
  if (filter.dateTags.length > 0) {
    return {
      scope: 'book',
      title: '日期词本联合复习',
      detail: `${filter.dateTags.length} 个词本：${filter.dateTags.join('、')}`,
    };
  }
  if (filter.tags.length > 0) {
    return { scope: 'book', title: '自定义词本复习', detail: filter.tags.join('、') };
  }
  return { scope: 'due', title: '今日到期复习', detail: toDateKey() };
}

export function useReviewQueue(options: { auto?: boolean } = {}): UseReviewQueueResult {
  const auto = options.auto ?? true;

  const [queue, setQueue] = useState<Word[]>([]);
  const [position, setPosition] = useState(0);
  const [dueCount, setDueCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<ReviewFilter>(DEFAULT_REVIEW_FILTER);
  const [label, setLabel] = useState<ReviewSessionLabel>(() => buildLabel(DEFAULT_REVIEW_FILTER));
  /** 自增 token：保证 restart 时 React 能感知到「同一 filter 也要重开」 */
  const requestToken = useRef(0);

  const start = useCallback(async (next: ReviewFilter, title?: string) => {
    requestToken.current += 1;
    const token = requestToken.current;
    setLoading(true);
    try {
      const today = toDateKey();
      const [words, count] = await Promise.all([
        buildQueue({ ...next, limit: next.limit ?? DEFAULT_LIMIT }, today),
        countDue(today),
      ]);
      if (token !== requestToken.current) return; // 已有更新的请求，丢弃旧结果
      setFilter(next);
      setLabel(buildLabel(next, title));
      setQueue(words);
      setDueCount(count);
      setPosition(0);
    } finally {
      if (token === requestToken.current) setLoading(false);
    }
  }, []);

  const startSelection = useCallback(
    async (wordIds: number[], title?: string) => {
      await start(
        { scope: 'selection', wordIds, dateTags: [], tags: [], dueOnly: false },
        title ?? `自选 ${wordIds.length} 个单词`,
      );
    },
    [start],
  );

  const restart = useCallback(async () => {
    await start(filter);
  }, [start, filter]);

  const refreshDueCount = useCallback(async () => {
    setDueCount(await countDue());
  }, []);

  // 首次挂载自动开一轮「今日到期」会话
  useEffect(() => {
    if (!auto) return;
    void start(DEFAULT_REVIEW_FILTER);
  }, [auto, start]);

  const total = queue.length;
  const finished = !loading && total > 0 ? position >= total : !loading && total === 0;
  const remaining = Math.max(total - position, 0);

  const advance = useCallback(() => {
    setPosition((p) => p + 1);
  }, []);

  const skip = useCallback(() => {
    setPosition((p) => p + 1);
  }, []);

  return useMemo(
    () => ({
      loading,
      queue,
      current: queue[position],
      position,
      total,
      remaining,
      finished,
      dueCount,
      filter,
      label,
      start,
      startSelection,
      restart,
      advance,
      skip,
      refreshDueCount,
    }),
    [
      loading,
      queue,
      position,
      total,
      remaining,
      finished,
      dueCount,
      filter,
      label,
      start,
      startSelection,
      restart,
      advance,
      skip,
      refreshDueCount,
    ],
  );
}

/** 预览某个 filter 能组出多少词（筛选器实时计数用），不落任何状态 */
export async function previewQueueSize(filter: ReviewFilter): Promise<number> {
  return countQueue(filter);
}
