import type { BackupReminder } from '../core/BackupService';

export interface BackupBannerProps {
  reminder: BackupReminder;
  onExport: (format: 'json' | 'csv') => void;
  onDismiss: () => void;
}

/** 数据安全提醒条：数据量超标或太久未备份时出现 */
export function BackupBanner({ reminder, onExport, onDismiss }: BackupBannerProps) {
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
      <p className="font-semibold">建议立即导出备份</p>
      <ul className="mt-1 list-disc pl-4 text-xs">
        {reminder.reasons.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-amber-600">当前共 {reminder.count} 条单词，全部保存在本机浏览器中。</p>
      <div className="mt-2 flex gap-2">
        <button type="button" className="wb-btn-primary" onClick={() => onExport('json')}>
          导出 JSON
        </button>
        <button type="button" className="wb-btn-ghost" onClick={() => onExport('csv')}>
          导出 CSV
        </button>
        <button type="button" className="wb-btn-ghost" onClick={onDismiss}>
          稍后再说
        </button>
      </div>
    </div>
  );
}

export default BackupBanner;
