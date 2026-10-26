import { useEffect, useMemo, useState } from 'react';
import { useWords } from '../../hooks/useWords';
import { removeWord, bulkRemoveWords } from '../../db/wordRepo';
import { TagInput } from '../../components/TagInput';
import { WordEditorModal } from '../../components/WordEditorModal';
import { captureWord, defineByAI, previewWord } from '../../core/WordService';
import type { DictionaryEntry } from '../../core/DictionaryService';
import type { Word } from '../../db/types';

/** 词库面板发往复习面板的批量请求 mode：recall=批量复习，coach=批量造句 */
export type BatchMode = 'recall' | 'coach';

export interface LibraryPanelProps {
  /** 批量复习 / 批量造句：把勾选的 id 交给复习面板开一轮自选会话 */
  onBatchReview: (wordIds: number[], mode: BatchMode, title: string) => void;
}

/**
 * 词库管理：多词本浏览（日期词本 / 自定义词本均可多选）、勾选后批量操作、
 * 单条编辑与 AI 兜底释义。
 */
export function LibraryPanel({ onBatchReview }: LibraryPanelProps) {
  const [dateTags, setDateTags] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [keyword, setKeyword] = useState('');
  const { words, tags: allTags, dateTags: allDateTags, loading } = useWords({
    dateTags,
    tags,
    keyword: keyword || undefined,
    limit: 200,
  });
  const [editing, setEditing] = useState<Word | undefined>();

  /* ---------- 多选状态 ---------- */
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const visibleIds = useMemo(() => words.map((w) => w.id).filter((id): id is number => id != null), [words]);
  const selectedIds = useMemo(
    () => visibleIds.filter((id) => selected.has(id)),
    [visibleIds, selected],
  );
  const allVisibleSelected = visibleIds.length > 0 && selectedIds.length === visibleIds.length;

  // 筛选条件变化后，清掉已经不在列表里的选择，避免出现「看不见却仍被选中」
  useEffect(() => {
    setSelected((prev) => {
      const visible = new Set(visibleIds);
      const next = new Set([...prev].filter((id) => visible.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [visibleIds]);

  const toggleOne = (id: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    setSelected((prev) =>
      prev.size > 0 && allVisibleSelected ? new Set() : new Set(visibleIds),
    );
  };

  /* ---------- 快速录入 ---------- */
  const [draft, setDraft] = useState('');
  const [draftTags, setDraftTags] = useState<string[]>([]);
  const [entry, setEntry] = useState<DictionaryEntry | null>(null);
  const [entryMissing, setEntryMissing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [aiBusyId, setAiBusyId] = useState<number | null>(null);

  const onPreview = async () => {
    if (!draft.trim()) return;
    const result = await previewWord(draft.trim(), false);
    setEntry(result);
    setEntryMissing(!result);
  };

  const onSave = async () => {
    if (!draft.trim()) return;
    setSaving(true);
    try {
      const result = await captureWord({
        word: draft.trim(),
        tags: draftTags,
        // 用户已确认过 AI 释义预览时优先沿用，避免重复请求
        meanings: entry?.meanings,
        phonetic: entry?.phonetic,
        example: entry?.example,
      });
      setDraft('');
      setDraftTags([]);
      setEntry(null);
      setEntryMissing(!result.hasDefinition);
    } finally {
      setSaving(false);
    }
  };

  /** 用 LLM 给输入框里的词补释义（预览，不落库） */
  const onDraftByAI = async () => {
    if (!draft.trim()) return;
    setSaving(true);
    try {
      const result = await defineByAI({ term: draft.trim() });
      if (result.ok) setEntry(result.data.entry);
      setEntryMissing(!result.ok);
      setDraft((prev) => prev); // 保持输入，用户确认后再录入
    } finally {
      setSaving(false);
    }
  };

  /** 给库里已有的某个词补 AI 释义并直接写回数据库 */
  const onRowFetchAI = async (w: Word) => {
    if (w.id == null) return;
    setAiBusyId(w.id);
    try {
      await defineByAI({ wordId: w.id });
    } finally {
      setAiBusyId(null);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-6">
      <section className="wb-card">
        <h3 className="text-sm font-semibold">快速录入（支持单词与词组，如 Model Context Protocol）</h3>
        <div className="mt-2 flex gap-2">
          <input
            className="wb-input"
            placeholder="输入单词或词组"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => void onPreview()}
          />
          <button
            type="button"
            className="wb-btn-primary shrink-0"
            onClick={() => void onSave()}
            disabled={saving || !draft.trim()}
          >
            录入
          </button>
        </div>
        {entry ? (
          <p className="mt-2 text-xs text-slate-500">
            {entry.phonetic ?? ''} {entry.meanings.map((m) => m.definition).join('；')}
          </p>
        ) : null}
        {entryMissing && !entry ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
            <span>本地词典未找到释义，请手动补充或使用 AI 获取。</span>
            <button type="button" className="wb-btn-primary py-1 text-xs" disabled={saving} onClick={() => void onDraftByAI()}>
              使用 AI 获取释义
            </button>
          </div>
        ) : null}
        <div className="mt-2">
          <TagInput value={draftTags} suggestions={allTags} onChange={setDraftTags} />
        </div>
      </section>

      <section className="wb-card">
        <div className="space-y-2">
          <div>
            <div className="mb-1 flex items-center gap-2">
              <p className="text-xs text-slate-500">日期词本（可多选）</p>
              <button type="button" className="text-xs text-brand-600 hover:underline" onClick={() => setDateTags([])}>
                清空
              </button>
            </div>
            <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
              {allDateTags.length === 0 ? (
                <p className="text-xs text-slate-400">暂无</p>
              ) : (
                allDateTags.map((d) => {
                  const checked = dateTags.includes(d);
                  return (
                    <label
                      key={d}
                      className={[
                        'flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-xs',
                        checked ? 'border-brand-300 bg-brand-50 text-brand-700' : 'border-slate-200 text-slate-600',
                      ].join(' ')}
                    >
                      <input
                        type="checkbox"
                        className="h-3 w-3 accent-brand-500"
                        checked={checked}
                        onChange={() =>
                          setDateTags((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]))
                        }
                      />
                      {d}
                    </label>
                  );
                })
              )}
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center gap-2">
              <p className="text-xs text-slate-500">自定义词本（可多选）</p>
              <button type="button" className="text-xs text-brand-600 hover:underline" onClick={() => setTags([])}>
                清空
              </button>
            </div>
            <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
              {allTags.length === 0 ? (
                <p className="text-xs text-slate-400">暂无</p>
              ) : (
                allTags.map((t) => {
                  const checked = tags.includes(t);
                  return (
                    <label
                      key={t}
                      className={[
                        'flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-xs',
                        checked ? 'border-brand-300 bg-brand-50 text-brand-700' : 'border-slate-200 text-slate-600',
                      ].join(' ')}
                    >
                      <input
                        type="checkbox"
                        className="h-3 w-3 accent-brand-500"
                        checked={checked}
                        onChange={() => setTags((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]))}
                      />
                      {t}
                    </label>
                  );
                })
              )}
            </div>
          </div>

          <input
            className="wb-input"
            placeholder="按单词/词组前缀搜索"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
        </div>

        {/* 批量操作条 */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-y border-slate-100 py-2">
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 accent-brand-500"
              checked={allVisibleSelected}
              onChange={toggleAll}
              disabled={visibleIds.length === 0}
            />
            <span>
              全选当前列表（{visibleIds.length}）
              {selectedIds.length > 0 ? (
                <b className="ml-1 text-brand-600">已选 {selectedIds.length}</b>
              ) : null}
            </span>
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="wb-btn-primary text-xs"
              disabled={selectedIds.length === 0}
              onClick={() => onBatchReview(selectedIds, 'recall', `批量复习 ${selectedIds.length} 个词`)}
            >
              批量复习
            </button>
            <button
              type="button"
              className="wb-btn-ghost text-xs"
              disabled={selectedIds.length === 0}
              onClick={() => onBatchReview(selectedIds, 'coach', `批量造句 ${selectedIds.length} 个词`)}
            >
              批量造句
            </button>
            <button
              type="button"
              className="wb-btn-ghost text-xs text-red-600"
              disabled={selectedIds.length === 0}
              onClick={() => {
                void bulkRemoveWords(selectedIds);
                setSelected(new Set());
              }}
            >
              删除所选
            </button>
            <button type="button" className="text-xs text-slate-400 hover:underline" onClick={() => setSelected(new Set())}>
              取消选择
            </button>
          </div>
        </div>

        <div className="mt-3 space-y-2">
          {loading ? (
            <p className="text-sm text-slate-400">加载中…</p>
          ) : words.length === 0 ? (
            <p className="text-sm text-slate-400">没有符合条件的单词。</p>
          ) : (
            words.map((w) => (
              <article
                key={w.id}
                className={[
                  'flex items-start gap-3 rounded-lg border px-3 py-2',
                  w.id != null && selected.has(w.id) ? 'border-brand-300 bg-brand-50/40' : 'border-slate-100',
                ].join(' ')}
              >
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 shrink-0 accent-brand-500"
                  checked={w.id != null && selected.has(w.id)}
                  onChange={() => w.id != null && toggleOne(w.id)}
                  aria-label={`选择 ${w.display}`}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">
                    {w.display}
                    <span className="ml-2 text-xs font-normal text-slate-400">{w.phonetic ?? ''}</span>
                  </p>
                  {w.meanings.length === 0 ? (
                    <p className="text-xs text-amber-600">未找到释义，请手动补充</p>
                  ) : (
                    <p className="truncate text-xs text-slate-500">
                      {w.meanings.map((m) => m.definition).join('；')}
                    </p>
                  )}
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    <span className="wb-tag">{w.dateTag}</span>
                    {w.tags.map((t) => (
                      <span key={t} className="wb-tag">
                        {t}
                      </span>
                    ))}
                    <span className="text-[11px] text-slate-400">
                      下次 {w.nextReviewDate} · 易错 {w.lapses}
                    </span>
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="text-xs text-brand-600 hover:underline"
                      onClick={() => setEditing(w)}
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      className="text-xs text-slate-400 hover:text-red-500"
                      onClick={() => w.id != null && void removeWord(w.id)}
                    >
                      删除
                    </button>
                  </div>
                  {w.meanings.length === 0 ? (
                    <button
                      type="button"
                      className="text-xs text-emerald-600 hover:underline disabled:opacity-50"
                      disabled={aiBusyId === w.id}
                      onClick={() => void onRowFetchAI(w)}
                    >
                      {aiBusyId === w.id ? '获取中…' : 'AI 释义'}
                    </button>
                  ) : null}
                </div>
              </article>
            ))
          )}
        </div>
      </section>

      {editing ? (
        <WordEditorModal word={editing} tagSuggestions={allTags} onClose={() => setEditing(undefined)} onSaved={() => setEditing(undefined)} />
      ) : null}
    </div>
  );
}

export default LibraryPanel;
