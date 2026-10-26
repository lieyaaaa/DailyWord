import { useState } from 'react';
import type { Word, WordMeaning } from '../db/types';
import { updateWord } from '../db/wordRepo';
import { defineByAI } from '../core/WordService';
import { TagInput } from './TagInput';

/**
 * 单词编辑弹窗：手动补充 / 修改释义与自定义标签。
 * 只在词典未命中或释义不准确时使用，落库走 updateWord。
 */
export interface WordEditorModalProps {
  word: Word;
  /** 已有标签，用于快速选择 */
  tagSuggestions?: string[];
  onClose: () => void;
  onSaved?: (word: Word) => void;
}

interface MeaningRow {
  partOfSpeech: string;
  definition: string;
}

export function WordEditorModal({ word, tagSuggestions, onClose, onSaved }: WordEditorModalProps) {
  const [display, setDisplay] = useState(word.display);
  const [phonetic, setPhonetic] = useState(word.phonetic ?? '');
  const [meanings, setMeanings] = useState<MeaningRow[]>(
    word.meanings.length > 0
      ? word.meanings.map((m) => ({ partOfSpeech: m.partOfSpeech, definition: m.definition }))
      : [{ partOfSpeech: '', definition: '' }],
  );
  const [tags, setTags] = useState<string[]>(word.tags);
  const [example, setExample] = useState(word.example ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [notice, setNotice] = useState('');

  /** 让 LLM 生成释义，填进表单（用户确认后再保存） */
  const onFetchAI = async () => {
    setAiLoading(true);
    setError('');
    setNotice('');
    try {
      const result = await defineByAI({ term: display.trim() || word.word });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      const entry = result.data.entry;
      setMeanings(entry.meanings.map((m) => ({ partOfSpeech: m.partOfSpeech, definition: m.definition })));
      if (!phonetic && entry.phonetic) setPhonetic(entry.phonetic);
      if (!example && entry.example) setExample(entry.example);
      setNotice(`已由 AI 生成释义（${entry.origin ?? 'LLM'}），确认无误后点保存`);
    } finally {
      setAiLoading(false);
    }
  };

  const updateRow = (index: number, patch: Partial<MeaningRow>) => {
    setMeanings((rows) => rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  const onSave = async () => {
    if (word.id == null) {
      setError('缺少主键，无法保存');
      return;
    }
    const cleaned: WordMeaning[] = meanings
      .map((m) => ({ partOfSpeech: m.partOfSpeech.trim(), definition: m.definition.trim() }))
      .filter((m) => m.definition.length > 0);

    setSaving(true);
    setError('');
    try {
      await updateWord(word.id, {
        display: display.trim() || word.display,
        phonetic: phonetic.trim() || undefined,
        meanings: cleaned,
        tags,
        example: example.trim() || undefined,
      });
      onSaved?.({ ...word, display, phonetic, meanings: cleaned, tags, example });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
      <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl">
        <header className="flex items-center justify-between">
          <h3 className="text-base font-semibold">编辑单词</h3>
          <button type="button" className="text-sm text-slate-400 hover:text-slate-600" onClick={onClose}>
            关闭
          </button>
        </header>

        <div className="mt-4 grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-xs text-slate-500">单词</label>
            <input className="wb-input" value={display} onChange={(e) => setDisplay(e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-500">音标</label>
            <input
              className="wb-input"
              placeholder="/ˈwɜːrd/"
              value={phonetic}
              onChange={(e) => setPhonetic(e.target.value)}
            />
          </div>
        </div>

        <div className="mt-3">
          <div className="mb-1 flex items-center justify-between">
            <label className="text-xs text-slate-500">释义</label>
            <div className="flex items-center gap-3">
              <button
                type="button"
                className="text-xs text-emerald-600 hover:underline disabled:opacity-50"
                disabled={aiLoading}
                onClick={() => void onFetchAI()}
              >
                {aiLoading ? 'AI 生成中…' : '使用 AI 获取释义'}
              </button>
              <button
                type="button"
                className="text-xs text-brand-600 hover:underline"
                onClick={() => setMeanings((rows) => [...rows, { partOfSpeech: '', definition: '' }])}
              >
                + 增加一条
              </button>
            </div>
          </div>
          <div className="space-y-2">
            {meanings.map((row, index) => (
              <div key={index} className="flex gap-2">
                <input
                  className="wb-input w-20 shrink-0"
                  placeholder="n."
                  value={row.partOfSpeech}
                  onChange={(e) => updateRow(index, { partOfSpeech: e.target.value })}
                />
                <input
                  className="wb-input"
                  placeholder="中文释义"
                  value={row.definition}
                  onChange={(e) => updateRow(index, { definition: e.target.value })}
                />
                <button
                  type="button"
                  className="shrink-0 text-xs text-slate-400 hover:text-red-500"
                  onClick={() => setMeanings((rows) => rows.filter((_, i) => i !== index))}
                >
                  删除
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-3">
          <label className="mb-1 block text-xs text-slate-500">例句（可选）</label>
          <input className="wb-input" value={example} onChange={(e) => setExample(e.target.value)} />
        </div>

        <div className="mt-3">
          <label className="mb-1 block text-xs text-slate-500">自定义词本</label>
          <TagInput value={tags} suggestions={tagSuggestions} onChange={setTags} />
        </div>

        {error ? <p className="mt-3 text-xs text-red-600">{error}</p> : null}
        {notice ? <p className="mt-2 text-xs text-emerald-600">{notice}</p> : null}

        <footer className="mt-4 flex justify-end gap-2">
          <button type="button" className="wb-btn-ghost" onClick={onClose} disabled={saving}>
            取消
          </button>
          <button type="button" className="wb-btn-primary" onClick={() => void onSave()} disabled={saving}>
            {saving ? '保存中…' : '保存'}
          </button>
        </footer>
      </div>
    </div>
  );
}

export default WordEditorModal;
