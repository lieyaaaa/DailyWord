import { useLiveQuery } from 'dexie-react-hooks';
import type { Word } from '../db/types';
import { listAllDateTags, listAllTags, listWords, type ListWordsOptions } from '../db/wordRepo';

export interface UseWordsResult {
  words: Word[];
  tags: string[];
  dateTags: string[];
  loading: boolean;
}

/** 词库列表：按日期词本（可多选）/ 自定义词本（可多选）/ 关键词筛选 */
export function useWords(filter: ListWordsOptions = {}): UseWordsResult {
  const { dateTag, dateTags, tag, tags, keyword, limit, offset } = filter;
  // liveQuery 依赖数组不能含 Array，转成稳定字符串
  const dateKey = (dateTags ?? []).slice().sort().join('|');
  const tagKey = (tags ?? []).slice().sort().join('|');

  const words = useLiveQuery(
    () =>
      listWords({
        dateTag,
        dateTags: dateKey ? dateKey.split('|') : [],
        tag,
        tags: tagKey ? tagKey.split('|') : [],
        keyword,
        limit,
        offset,
      }),
    [dateTag, dateKey, tag, tagKey, keyword, limit, offset],
  );
  const tagsOptions = useLiveQuery(() => listAllTags(), []);
  const dateTagsOptions = useLiveQuery(() => listAllDateTags(), []);

  return {
    words: words ?? [],
    tags: tagsOptions ?? [],
    dateTags: dateTagsOptions ?? [],
    loading: words === undefined,
  };
}
