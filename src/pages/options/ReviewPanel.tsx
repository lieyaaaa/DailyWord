import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { ReviewFilter, ReviewQuality } from '../../db/types';
import { listAllDateTags, listAllTags } from '../../db/wordRepo';
import { reviewByRecall } from '../../core/ReviewService';
import { defineByAI } from '../../core/WordService';
import type { CoachGrade } from '../../core/SentenceCoachService';
import { previewQueueSize, useReviewQueue } from '../../hooks/useReviewQueue';
import { WordCard } from '../../components/WordCard';
import { BackupBanner } from '../../components/BackupBanner';
import { ReviewFilterBar } from '../../components/ReviewFilterBar';
import { useBackupReminder } from '../../hooks/useBackupReminder';
import { buildCSVBackup, buildJSONBackup, downloadText, markBackedUp } from '../../core/BackupService';
import { toDateKey } from '../../shared/date';

/**
 * 词库面板发来的「批量复习 / 批量造句」请求。
 * token 自增是为了让用户重复提交同一批词时也能重新开一轮。
 */
export interface ReviewRequest {
  token: number;
  wordIds: number[];
  mode: 'recall' | 'coach';
  title: string;
}

export interface ReviewPanelProps {
  request?: ReviewRequest | null;
}

/**
 * 复习面板。
 *
 * 队列完全由 useReviewQueue 托管：开一轮＝取一次快照，之后只按指针步进，
 * 因此「选了多个词却只复习一个就显示完成」的问题不复存在。
 */
export function ReviewPanel({ request }: ReviewPanelProps) {
  const {
    loading,
    current,
    total,
    position,
    remaining,
    finished,
    dueCount,
    label,
    start,
    startSelection,
    restart,
    advance,
    refreshDueCount,
  } = useReviewQueue();

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [showFilter, setShowFilter] = useState(true);
  const [selectedDateTags, setSelectedDateTags] = useState<string[]>([]);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [dueOnly, setDueOnly] = useState(true);
  const [matchCount, setMatchCount] = useState(0);
  /** 批量造句模式：每个词自动展开 LLM 造句 */
  const [forceCoach, setForceCoach] = useState(false);

  const dateTags = useLiveQuery(() => listAllDateTags(), []) ?? [];
  const tags = useLiveQuery(() => listAllTags(), []) ?? [];
  const { reminder, dismissed, dismiss } = useBackupReminder();

  /** 筛选器当前对应的 ReviewFilter */
  const currentFilter: ReviewFilter = useMemo(() => {
    const useBook = selectedDateTags.length > 0 || selectedTags.length > 0;
    return {
      scope: useBook ? 'book' : 'due',
      dateTags: selectedDateTags,
      tags: selectedTags,
      wordIds: [],
      dueOnly: useBook ? dueOnly : true,
    };
  }, [selectedDateTags, selectedTags, dueOnly]);

  const dateKey = selectedDateTags.join('|');
  const tagKey = selectedTags.join('|');

  // 实时预览命中数量
  useEffect(() => {
    let alive = true;
    void previewQueueSize(currentFilter).then((n) => {
      if (alive) setMatchCount(n);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateKey, tagKey, dueOnly]);

  // 响应词库面板的批量请求
  useEffect(() => {
    if (!request || request.wordIds.length === 0) return;
    setForceCoach(request.mode === 'coach');
    void startSelection(request.wordIds, request.title);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.token]);

  const runReview = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      await action();
    } catch (error) {
      // 单词被删除等异常情况：提示后仍然前进，保证队列一定能走完
      setNotice(error instanceof Error ? error.message : '本次复习未能记录');
    } finally {
      setBusy(false);
      advance();
      void refreshDueCount();
    }
  };

  const onRecall = (quality: ReviewQuality) => {
    if (!current?.id) return;
    const id = current.id;
    void runReview(async () => {
      await reviewByRecall(id, quality);
    });
  };

  const onCoachFinished = (_grade: CoachGrade) => {
    advance();
    void refreshDueCount();
  };

  const onFetchAI = async () => {
    if (!current?.id) return;
    const id = current.id;
    setBusy(true);
    setNotice('');
    try {
      const result = await defineByAI({ wordId: id });
      setNotice(result.ok ? '已通过 AI 补全释义' : result.message);
    } finally {
      setBusy(false);
    }
  };

  const onStartFilter = async () => {
    setBusy(true);
    try {
      await start(currentFilter);
    } finally {
      setBusy(false);
    }
  };

  const onRestartSameBatch = async () => {
    setBusy(true);
    try {
      await restart();
    } finally {
      setBusy(false);
    }
  };

  const onExport = async (format: 'json' | 'csv') => {
    const content = format === 'json' ? await buildJSONBackup() : await buildCSVBackup();
    downloadText(
      `word-buddy-${toDateKey()}.${format}`,
      content,
      format === 'json' ? 'application/json' : 'text/csv',
    );
    await markBackedUp();
    dismiss();
  };

  const reviewedCount = Math.min(position, total);

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-6">
      {reminder?.needed && !dismissed ? (
        <BackupBanner reminder={reminder} onExport={(f) => void onExport(f)} onDismiss={dismiss} />
      ) : null}

      <header className="flex items-baseline justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">
            {label.title} · {reviewedCount}/{total}
          </h2>
          <p className="truncate text-xs text-slate-500">{label.detail}</p>
        </div>
        <span className="shrink-0 text-sm text-slate-500">
          {loading ? '加载中…' : finished ? '本轮已完成' : `还剩 ${remaining} 个`}
        </span>
      </header>

      <div className="flex items-center justify-between rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600">
        <span>
          今日另有到期 <b className="text-brand-600">{dueCount}</b> 个未进本轮队列
        </span>
        <button type="button" className="text-brand-600 hover:underline" onClick={() => setShowFilter((v) => !v)}>
          {showFilter ? '收起筛选器' : '展开筛选器'}
        </button>
      </div>

      {showFilter ? (
        <ReviewFilterBar
          dateTags={dateTags}
          tags={tags}
          selectedDateTags={selectedDateTags}
          selectedTags={selectedTags}
          dueOnly={dueOnly}
          count={matchCount}
          busy={busy || loading}
          onToggleDateTag={(d) =>
            setSelectedDateTags((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]))
          }
          onToggleTag={(t) =>
            setSelectedTags((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]))
          }
          onSetDateTags={setSelectedDateTags}
          onSetTags={setSelectedTags}
          onSetDueOnly={setDueOnly}
          onStart={() => {
            setForceCoach(false);
            void onStartFilter();
          }}
        />
      ) : null}

      {notice ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
          {notice}
        </p>
      ) : null}

      {current ? (
        <WordCard
          key={current.id}
          word={current}
          busy={busy}
          progress={{ index: position + 1, total }}
          defaultCoach={forceCoach}
          onRecall={(q) => onRecall(q)}
          onCoachFinished={onCoachFinished}
          onSkip={advance}
          onFetchAIDefinition={current.meanings.length === 0 ? () => void onFetchAI() : undefined}
        />
      ) : (
        <div className="wb-card text-center">
          <p className="text-base font-semibold text-emerald-600">
            {loading ? '正在准备队列…' : '本轮复习已全部完成 🎉'}
          </p>
          <p className="mt-1 text-sm text-slate-500">
            {loading
              ? '稍等一下'
              : total === 0
                ? '当前筛选条件下没有需要复习的单词，换个词本或取消「只看到期」再试试。'
                : `本轮共完成 ${total} 个单词，间隔会在下次复习时继续拉长。`}
          </p>
          {!loading ? (
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              <button type="button" className="wb-btn-primary" disabled={busy} onClick={() => void onRestartSameBatch()}>
                再复习这批词（{total} 个）
              </button>
              <button
                type="button"
                className="wb-btn-ghost"
                disabled={busy}
                onClick={() => {
                  setSelectedDateTags([]);
                  setSelectedTags([]);
                  setDueOnly(true);
                  setForceCoach(false);
                  void start({ scope: 'due', dateTags: [], tags: [], wordIds: [], dueOnly: true });
                }}
              >
                回到今日到期队列
              </button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

export default ReviewPanel;
