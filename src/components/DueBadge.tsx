export interface DueBadgeProps {
  /** 今日待复习数量 */
  count: number;
  /** 点击后打开全屏复习面板 */
  onClick?: () => void;
}

/** 待复习数量徽章 */
export function DueBadge({ count, onClick }: DueBadgeProps) {
  const hasDue = count > 0;
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        'inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-medium transition-colors',
        hasDue
          ? 'bg-red-50 text-red-600 hover:bg-red-100'
          : 'bg-emerald-50 text-emerald-600 hover:bg-emerald-100',
      ].join(' ')}
    >
      <span
        className={[
          'inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1 text-[11px] font-bold text-white',
          hasDue ? 'bg-red-500' : 'bg-emerald-500',
        ].join(' ')}
      >
        {hasDue ? (count > 99 ? '99+' : count) : 0}
      </span>
      {hasDue ? '个单词待复习' : '今日已清零'}
    </button>
  );
}

export default DueBadge;
