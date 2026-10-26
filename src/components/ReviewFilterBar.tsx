import { useMemo } from 'react';

/**
 * 复习范围筛选器。
 *
 * 与旧版最大的区别：**日期词本和自定义词本都可以多选**，勾选多个日期词本后
 * 点「开始联合复习」即可一次性跨词本复习。
 *
 * 本组件是纯展示 + 事件回传，不做任何数据库操作，符合「业务逻辑不进组件」的分层约束。
 */
export interface ReviewFilterBarProps {
  /** 全部日期词本（倒序） */
  dateTags: string[];
  /** 全部自定义词本 */
  tags: string[];
  selectedDateTags: string[];
  selectedTags: string[];
  /** 词本联合模式下是否只复习到期词 */
  dueOnly: boolean;
  /** 当前条件下的可复习数量 */
  count: number;
  busy?: boolean;
  onToggleDateTag: (tag: string) => void;
  onToggleTag: (tag: string) => void;
  onSetDateTags: (tags: string[]) => void;
  onSetTags: (tags: string[]) => void;
  onSetDueOnly: (value: boolean) => void;
  onStart: () => void;
}

export function ReviewFilterBar({
  dateTags,
  tags,
  selectedDateTags,
  selectedTags,
  dueOnly,
  count,
  busy,
  onToggleDateTag,
  onToggleTag,
  onSetDateTags,
  onSetTags,
  onSetDueOnly,
  onStart,
}: ReviewFilterBarProps) {
  const allDatesSelected = dateTags.length > 0 && selectedDateTags.length === dateTags.length;
  const allTagsSelected = tags.length > 0 && selectedTags.length === tags.length;

  const summary = useMemo(() => {
    const parts: string[] = [];
    if (selectedDateTags.length > 0) parts.push(`${selectedDateTags.length} 个日期词本`);
    if (selectedTags.length > 0) parts.push(`${selectedTags.length} 个自定义词本`);
    if (parts.length === 0) return '今日到期';
    return parts.join(' + ');
  }, [selectedDateTags, selectedTags]);

  return (
    <section className="wb-card space-y-3">
      <header className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">复习范围</h3>
        <div className="flex gap-1">
          <button
            type="button"
            className="text-xs text-brand-600 hover:underline"
            onClick={() => onSetDateTags(allDatesSelected ? [] : dateTags)}
          >
            {allDatesSelected ? '取消全选日期' : '全选日期'}
          </button>
          <span className="text-slate-300">|</span>
          <button
            type="button"
            className="text-xs text-slate-500 hover:underline"
            onClick={() => {
              onSetDateTags([]);
              onSetTags([]);
              onSetDueOnly(true);
            }}
          >
            重置
          </button>
        </div>
      </header>

      <div>
        <p className="mb-1 text-xs text-slate-500">日期词本（可多选，跨天联合复习）</p>
        {dateTags.length === 0 ? (
          <p className="text-xs text-slate-400">还没有日期词本，先去「词库」录入几个单词。</p>
        ) : (
          <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
            {dateTags.map((d) => {
              const checked = selectedDateTags.includes(d);
              return (
                <label
                  key={d}
                  className={[
                    'flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-xs transition-colors',
                    checked
                      ? 'border-brand-300 bg-brand-50 text-brand-700'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
                  ].join(' ')}
                >
                  <input
                    type="checkbox"
                    className="h-3 w-3 accent-brand-500"
                    checked={checked}
                    onChange={() => onToggleDateTag(d)}
                  />
                  {d}
                </label>
              );
            })}
          </div>
        )}
      </div>

      <div>
        <p className="mb-1 text-xs text-slate-500">自定义词本（可多选）</p>
        {tags.length === 0 ? (
          <p className="text-xs text-slate-400">暂无自定义标签。</p>
        ) : (
          <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
            {tags.map((t) => {
              const checked = selectedTags.includes(t);
              return (
                <label
                  key={t}
                  className={[
                    'flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-xs transition-colors',
                    checked
                      ? 'border-brand-300 bg-brand-50 text-brand-700'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
                  ].join(' ')}
                >
                  <input
                    type="checkbox"
                    className="h-3 w-3 accent-brand-500"
                    checked={checked}
                    onChange={() => onToggleTag(t)}
                  />
                  {t}
                </label>
              );
            })}
          </div>
        )}
        {tags.length > 0 ? (
          <button
            type="button"
            className="mt-1 text-xs text-brand-600 hover:underline"
            onClick={() => onSetTags(allTagsSelected ? [] : tags)}
          >
            {allTagsSelected ? '取消全选标签' : '全选标签'}
          </button>
        ) : null}
      </div>

      <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600">
        <input
          type="checkbox"
          className="h-3.5 w-3.5 accent-brand-500"
          checked={dueOnly}
          onChange={(e) => onSetDueOnly(e.target.checked)}
        />
        只复习已到期的单词（取消勾选则复习该范围内的全部单词）
      </label>

      <footer className="flex items-center justify-between gap-3 border-t border-slate-100 pt-3">
        <span className="text-xs text-slate-500">
          {summary} · 命中 <b className="text-brand-600">{count}</b> 个
        </span>
        <button
          type="button"
          className="wb-btn-primary shrink-0"
          disabled={busy || count === 0}
          onClick={onStart}
        >
          {busy ? '准备中…' : '开始联合复习'}
        </button>
      </footer>
    </section>
  );
}

export default ReviewFilterBar;
