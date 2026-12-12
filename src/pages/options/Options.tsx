import { useCallback, useEffect, useState } from 'react';
import { ReviewPanel, type ReviewRequest } from './ReviewPanel';
import { LibraryPanel } from './LibraryPanel';
import { DataPanel } from './DataPanel';
import { SettingsPanel } from './SettingsPanel';
import { enrichMissingDefinitionsOnce, flushPendingWordsOnce } from '../../core/WordService';

type TabKey = 'review' | 'library' | 'data' | 'settings';

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'review', label: '复习' },
  { key: 'library', label: '词库' },
  { key: 'data', label: '数据' },
  { key: 'settings', label: '设置' },
];

/**
 * Options：全屏复习面板 + 词库管理 + 数据管理 + 设置。
 *
 * 四个面板常驻挂载（用 display 切换），这样切 Tab 时复习队列的进度不会因为
 * 组件卸载而丢失——这是之前「复习到一半像重新开始」的另一个诱因。
 */
export function Options() {
  const [tab, setTab] = useState<TabKey>('review');
  const [reviewRequest, setReviewRequest] = useState<ReviewRequest | null>(null);

  // 与 Popup 同样的两件事：归档划词队列 + 给空着释义的词补一次离线词典。
  // 跨页面锁保证与 Popup 同时打开时只有一个页面在跑。
  useEffect(() => {
    void flushPendingWordsOnce().then(() => enrichMissingDefinitionsOnce(50));
  }, []);

  /** 词库面板的批量操作：切到复习页并开一轮自选会话 */
  const startBatch = useCallback((wordIds: number[], mode: 'recall' | 'coach', title: string) => {
    if (wordIds.length === 0) return;
    setReviewRequest((prev) => ({ token: (prev?.token ?? 0) + 1, wordIds, mode, title }));
    setTab('review');
  }, []);

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-6 py-3">
          <h1 className="text-base font-semibold">WordBuddy · 每日单词</h1>
          <nav className="flex gap-1">
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={[
                  'rounded-lg px-3 py-1.5 text-sm transition-colors',
                  tab === t.key ? 'bg-brand-500 text-white' : 'text-slate-600 hover:bg-slate-100',
                ].join(' ')}
              >
                {t.label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main>
        <div style={{ display: tab === 'review' ? 'block' : 'none' }}>
          <ReviewPanel request={reviewRequest} />
        </div>
        <div style={{ display: tab === 'library' ? 'block' : 'none' }}>
          <LibraryPanel onBatchReview={startBatch} />
        </div>
        <div style={{ display: tab === 'data' ? 'block' : 'none' }}>
          <DataPanel />
        </div>
        <div style={{ display: tab === 'settings' ? 'block' : 'none' }}>
          <SettingsPanel />
        </div>
      </main>
    </div>
  );
}

export default Options;
