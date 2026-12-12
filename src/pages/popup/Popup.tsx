import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { DueBadge } from '../../components/DueBadge';
import { TagInput } from '../../components/TagInput';
import { useDueWords } from '../../hooks/useDueWords';
import {
  captureWord,
  defineByAI,
  enrichMissingDefinitionsOnce,
  flushPendingWordsOnce,
  listRecentWords,
  previewWord,
} from '../../core/WordService';
import type { DictionaryEntry } from '../../core/DictionaryService';
import { listAllTags } from '../../db/wordRepo';
import { openOptionsPage } from '../../shared/chrome';

/**
 * Popup：快捷查词录入。
 * 组件内不含任何算法与持久化逻辑，全部委托给 core 层。
 */
export function Popup() {
  const { count } = useDueWords();
  const [keyword, setKeyword] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [entry, setEntry] = useState<DictionaryEntry | null>(null);
  const [looking, setLooking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState('');
  /** 词典未命中时用户手填的释义 */
  const [manualMeaning, setManualMeaning] = useState('');
  /** 是否已查询过但未命中，用于控制「未找到释义」提示 */
  const [missed, setMissed] = useState(false);

  const tagSuggestions = useLiveQuery(() => listAllTags(), []) ?? [];
  const recent = useLiveQuery(() => listRecentWords(5), []) ?? [];

  // Content Script 划词抓取的词暂存于 storage 队列，打开 Popup 时统一归档落库；
  // 顺带给「当时词典没命中而空着释义」的词补一次离线词典。
  // 两者都带跨页面锁，StrictMode 双跑 / Popup 与 Options 同时打开都只会执行一次。
  useEffect(() => {
    let alive = true;
    void flushPendingWordsOnce().then((result) => {
      if (!alive) return;
      if (result && result.imported > 0) setToast(`已从网页划词收录 ${result.imported} 个单词`);
      return enrichMissingDefinitionsOnce(30);
    });
    return () => {
      alive = false;
    };
  }, []);

  const onLookup = async () => {
    const w = keyword.trim();
    if (!w) return;
    setLooking(true);
    setToast('');
    try {
      const result = await previewWord(w, false);
      setEntry(result);
      setMissed(!result);
      if (!result) setToast('未找到释义，请手动补充，或点「使用 AI 获取释义」');
    } finally {
      setLooking(false);
    }
  };

  /** 离线词典查不到时，用 LLM 兜底补全释义 */
  const onLookupByAI = async () => {
    const w = keyword.trim();
    if (!w) return;
    setLooking(true);
    setToast('');
    try {
      const result = await defineByAI({ term: w });
      if (result.ok) {
        setEntry(result.data.entry);
        setToast(`已由 AI 补全释义（${result.data.entry.origin ?? 'LLM'}）`);
      } else {
        setToast(result.message);
      }
    } finally {
      setLooking(false);
    }
  };

  const onSave = async () => {
    const w = keyword.trim();
    if (!w) return;
    setSaving(true);
    try {
      const manual = manualMeaning.trim();
      const { hasDefinition } = await captureWord({
        word: w,
        tags,
        meanings: manual ? [{ partOfSpeech: '', definition: manual }] : undefined,
      });
      setToast(hasDefinition ? `已加入今日词本：${w}` : `已保存：${w}（释义为手动补充）`);
      setKeyword('');
      setTags([]);
      setEntry(null);
      setManualMeaning('');
      setMissed(false);
    } catch (error) {
      setToast(error instanceof Error ? error.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-4">
      <header className="flex items-center justify-between">
        <h1 className="text-base font-semibold text-slate-900">WordBuddy</h1>
        <DueBadge count={count} onClick={openOptionsPage} />
      </header>

      <div className="mt-4 flex gap-2">
        <input
          className="wb-input"
          placeholder="输入单词或词组，回车查询"
          value={keyword}
          onChange={(e) => {
            setKeyword(e.target.value);
            setMissed(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void onLookup();
          }}
        />
        <button type="button" className="wb-btn-primary shrink-0" onClick={() => void onLookup()} disabled={looking}>
          {looking ? '查询中' : '查询'}
        </button>
      </div>

      {!entry && missed ? (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-700">
          <p>未找到释义，请手动补充，或交给 AI。</p>
          <button
            type="button"
            className="wb-btn-primary mt-2 py-1 text-xs"
            disabled={looking || !keyword.trim()}
            onClick={() => void onLookupByAI()}
          >
            {looking ? '请求中…' : '使用 AI 获取释义'}
          </button>
        </div>
      ) : null}

      {entry ? (
        <div className="wb-card mt-3">
          <p className="text-lg font-semibold">{entry.display ?? entry.word}</p>
          {entry.phonetic ? <p className="text-xs text-slate-400">{entry.phonetic}</p> : null}
          <ul className="mt-2 space-y-1 text-sm">
            {entry.meanings.map((m, i) => (
              <li key={i}>
                {m.partOfSpeech ? <span className="mr-1 text-xs text-brand-600">{m.partOfSpeech}</span> : null}
                {m.definition}
              </li>
            ))}
          </ul>
          {entry.example ? (
            <p className="mt-2 rounded-lg bg-slate-50 px-2 py-1 text-xs italic text-slate-500">
              {entry.example}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="mt-3">
        <p className="mb-1 text-xs text-slate-500">释义（离线词典未命中时请手动补充）</p>
        <textarea
          className="wb-input h-16 resize-none"
          placeholder="例如：v. 放弃；抛弃"
          value={manualMeaning}
          onChange={(e) => setManualMeaning(e.target.value)}
        />
      </div>

      <div className="mt-3">
        <p className="mb-1 text-xs text-slate-500">自定义词本</p>
        <TagInput value={tags} suggestions={tagSuggestions} onChange={setTags} />
      </div>

      <button type="button" className="wb-btn-primary mt-3 w-full" onClick={() => void onSave()} disabled={saving || !keyword.trim()}>
        {saving ? '保存中…' : '加入今日词本'}
      </button>

      {toast ? <p className="mt-2 text-xs text-slate-500">{toast}</p> : null}

      {recent.length > 0 ? (
        <div className="mt-4 border-t border-slate-100 pt-3">
          <p className="text-xs text-slate-400">最近录入</p>
          <ul className="mt-1 space-y-1">
            {recent.map((w) => (
              <li key={w.id} className="flex items-center justify-between text-xs text-slate-600">
                <span className="truncate">{w.display}</span>
                <span className="ml-2 shrink-0 text-slate-400">{w.tags.join(' / ') || w.dateTag}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <button type="button" className="wb-btn-ghost mt-4 w-full" onClick={openOptionsPage}>
        打开全屏复习面板
      </button>
    </div>
  );
}

export default Popup;
