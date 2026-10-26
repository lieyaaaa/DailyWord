import { useCallback, useEffect, useState } from 'react';
import type { Word } from '../db/types';
import {
  draftPracticeSentence,
  submitTranslation,
  type CoachDraft,
  type CoachGrade,
} from '../core/SentenceCoachService';

/**
 * 造句人机协同 UI：LLM 生成例句 -> 用户写中文翻译 -> LLM 评分 -> 计入 SM-2。
 * 组件只负责流程与展示，所有调用都由 SentenceCoachService 完成。
 */
export interface SentenceCoachProps {
  word: Word;
  /** 评分完成，交由父组件推进队列 */
  onFinished: (grade: CoachGrade) => void;
  onCancel: () => void;
}

type Step = 'generating' | 'answering' | 'grading' | 'result';

export function SentenceCoach({ word, onFinished, onCancel }: SentenceCoachProps) {
  const [step, setStep] = useState<Step>('generating');
  const [draft, setDraft] = useState<CoachDraft>();
  const [translation, setTranslation] = useState('');
  const [grade, setGrade] = useState<CoachGrade>();
  const [error, setError] = useState('');

  const generate = useCallback(async () => {
    setStep('generating');
    setError('');
    setGrade(undefined);
    const result = await draftPracticeSentence(word);
    if (result.ok) {
      setDraft(result.data);
      setTranslation('');
      setStep('answering');
      return;
    }
    setError(result.message);
    setStep('answering');
  }, [word]);

  useEffect(() => {
    void generate();
  }, [generate]);

  const onSubmit = async () => {
    if (!draft) return;
    setStep('grading');
    setError('');
    const result = await submitTranslation(word, draft, translation);
    if (result.ok) {
      setGrade(result.data);
      setStep('result');
      return;
    }
    setError(result.message);
    setStep('answering');
  };

  return (
    <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <header className="flex items-center justify-between">
        <p className="text-xs font-semibold text-slate-600">造句练习 · 人机协同</p>
        <button type="button" className="text-xs text-slate-400 hover:text-slate-600" onClick={onCancel}>
          取消
        </button>
      </header>

      {step === 'generating' ? (
        <p className="mt-3 text-sm text-slate-500">正在生成例句…</p>
      ) : null}

      {step !== 'generating' && draft ? (
        <>
          {!draft.fromLLM ? (
            <p className="mt-2 rounded-lg bg-amber-50 px-2 py-1 text-[11px] text-amber-700">
              {draft.warning ?? 'LLM 不可用，已改用词库自带例句'}
            </p>
          ) : null}
          <p className="mt-3 rounded-lg bg-white px-3 py-2 text-sm leading-relaxed text-slate-800">
            {draft.sentence}
          </p>
          {draft.model ? (
            <p className="mt-1 text-[11px] text-slate-400">例句由 {draft.model} 生成</p>
          ) : null}
        </>
      ) : null}

      {step === 'answering' && draft ? (
        <div className="mt-3">
          <textarea
            className="wb-input h-20 resize-none"
            placeholder="请写出这句话的中文翻译…"
            value={translation}
            onChange={(e) => setTranslation(e.target.value)}
          />
          <div className="mt-2 flex items-center justify-between">
            <button type="button" className="text-xs text-slate-500 hover:text-brand-600" onClick={() => void generate()}>
              换一句
            </button>
            <button
              type="button"
              className="wb-btn-primary"
              disabled={translation.trim().length === 0}
              onClick={() => void onSubmit()}
            >
              提交翻译
            </button>
          </div>
        </div>
      ) : null}

      {step === 'grading' ? <p className="mt-3 text-sm text-slate-500">正在评分…</p> : null}

      {step === 'result' && grade ? (
        <div className="mt-3 space-y-2">
          <div
            className={[
              'rounded-lg border p-2',
              grade.passed ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50',
            ].join(' ')}
          >
            <p className="text-sm font-semibold">
              {grade.passed ? '通过' : '未达标'} · {grade.score} 分
              <span className="ml-2 text-xs font-normal text-slate-500">
                折算 SM-2 评分 {grade.quality}，下次复习 {grade.nextReviewDate}（+{grade.nextInterval} 天）
              </span>
            </p>
            <p className="mt-1 text-xs leading-relaxed text-slate-700">{grade.comment}</p>
            {grade.suggestion ? (
              <p className="mt-1 text-xs text-slate-500">参考译文：{grade.suggestion}</p>
            ) : null}
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" className="wb-btn-ghost" onClick={() => void generate()}>
              再练一次
            </button>
            <button type="button" className="wb-btn-primary" onClick={() => onFinished(grade)}>
              下一个单词
            </button>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-700">
          <p>{error}</p>
          <div className="mt-2 flex gap-2">
            <button type="button" className="wb-btn-ghost" onClick={() => void generate()}>
              重试
            </button>
            <button type="button" className="wb-btn-ghost" onClick={onCancel}>
              返回
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default SentenceCoach;
