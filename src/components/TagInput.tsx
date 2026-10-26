import { useState } from 'react';

/** 自定义词本标签输入（如 CET6 / 易错词），支持回车与逗号分隔批量添加 */
export interface TagInputProps {
  value: string[];
  /** 已有标签，点击快速添加 */
  suggestions?: string[];
  onChange: (tags: string[]) => void;
  placeholder?: string;
}

export function TagInput({ value, suggestions = [], onChange, placeholder }: TagInputProps) {
  const [draft, setDraft] = useState('');

  const commit = (raw: string) => {
    const parts = raw
      .split(/[,，\s]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    const merged = [...value];
    for (const part of parts) {
      if (!merged.some((t) => t.toLowerCase() === part.toLowerCase())) merged.push(part);
    }
    onChange(merged);
    setDraft('');
  };

  return (
    <div>
      <div className="flex flex-wrap gap-1.5">
        {value.map((tag) => (
          <span key={tag} className="wb-tag">
            {tag}
            <button
              type="button"
              className="text-brand-400 hover:text-brand-700"
              onClick={() => onChange(value.filter((t) => t !== tag))}
              aria-label={`移除标签 ${tag}`}
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <input
        className="wb-input mt-2"
        value={draft}
        placeholder={placeholder ?? '输入标签后回车，多个标签用逗号分隔'}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',' || e.key === '，') {
            e.preventDefault();
            commit(draft);
          }
        }}
        onBlur={() => commit(draft)}
      />
      {suggestions.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {suggestions
            .filter((s) => !value.some((t) => t.toLowerCase() === s.toLowerCase()))
            .slice(0, 10)
            .map((s) => (
              <button
                key={s}
                type="button"
                className="rounded-full border border-dashed border-slate-300 px-2 py-0.5 text-xs text-slate-500 hover:border-brand-500 hover:text-brand-600"
                onClick={() => onChange([...value, s])}
              >
                + {s}
              </button>
            ))}
        </div>
      ) : null}
    </div>
  );
}

export default TagInput;
