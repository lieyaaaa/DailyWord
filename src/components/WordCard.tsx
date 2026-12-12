import { useMemo, useState } from 'react';
import type { ReviewQuality, Word } from '../db/types';
import { formatInterval, previewIntervals } from '../core/SM2Engine';
import type { CoachGrade } from '../core/SentenceCoachService';
import { SentenceCoach } from './SentenceCoach';

/**
 * 复习卡片。
 *
 * 这是「React 如何调用业务层 SM-2」的标准示例：
 *  - 组件不实现任何算法，只调用 previewIntervals() 做按钮文案预览；
 *  - 真正的调度由父组件注入的回调交给 ReviewService 完成；
 *  - 造句人机协同的全部流程封装在 SentenceCoach 内，这里只控制挂载与关闭；
 *  - Props 全部用 interface 声明，便于后续复用与替换（如换成闪卡模式）。
 */
export interface WordCardProps {
  word: Word;
  /** 回忆式评分回调 */
  onRecall: (quality: ReviewQuality) => void | Promise<void>;
  /** 造句练习完成回调，由父组件推进复习队列 */
  onCoachFinished?: (grade: CoachGrade) => void;
  /** 跳过当前单词（不写 SM-2，直接前进） */
  onSkip?: () => void;
  /** 提供该方法时，卡片在缺少释义的情况下展示【使用 AI 获取释义】 */
  onFetchAIDefinition?: () => void | Promise<void>;
  /** 是否正在提交，防止连点 */
  busy?: boolean;
  /** 显示序号 / 总数 */
  progress?: { index: number; total: number };
  /** 挂载即展开 LLM 造句（批量造句模式） */
  defaultCoach?: boolean;
}

const QUALITY_LABELS: Record<ReviewQuality, string> = {
  0: '完全不会',
  1: '没印象',
  2: '很模糊',
  3: '有点印象',
  4: '想起来了',
  5: '脱口而出',
};

export function WordCard({
  word,
  onRecall,
  onCoachFinished,
  onSkip,
  onFetchAIDefinition,
  busy,
  progress,
  defaultCoach,
}: WordCardProps) {
  const [revealed, setRevealed] = useState(Boolean(defaultCoach));
  const [coaching, setCoaching] = useState(Boolean(defaultCoach));

  // 预览：每个评分对应的下次间隔（纯展示，不写库）
  const intervals = useMemo(
    () =>
      previewIntervals({
        repetitions: word.repetitions,
        interval: word.interval,
        easeFactor: word.easeFactor,
        phase: word.phase,
      }),
    [word.repetitions, word.interval, word.easeFactor, word.phase],
  );

  const hasMeaning = word.meanings.length > 0;

  return (
    <section className="wb-card animate-fade-in">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">{word.display}</h2>
          {word.phonetic ? <p className="mt-0.5 text-xs text-slate-400">{word.phonetic}</p> : null}
        </div>
        <div className="text-right text-xs text-slate-400">
          {progress ? (
            <p>
              第 {progress.index} / {progress.total} 个
            </p>
          ) : null}
          <p>易错 {word.lapses} 次</p>
          {word.phase === 'learning' ? (
            <p>
              学习阶段 · 第 {Math.min(word.repetitions + 1, 8)} / 8 步
            </p>
          ) : (
            <p>
              间隔 {Math.round(word.interval)} 天 · EF {word.easeFactor}
            </p>
          )}
        </div>
      </header>

      <div className="mt-4">
        {revealed ? (
          hasMeaning ? (
            <ul className="space-y-1 text-sm text-slate-700">
              {word.meanings.map((m, i) => (
                <li key={i}>
                  {m.partOfSpeech ? (
                    <span className="mr-1 text-xs text-brand-600">{m.partOfSpeech}</span>
                  ) : null}
                  {m.definition}
                </li>
              ))}
            </ul>
          ) : (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-700">
              <p>未找到释义，请手动补充</p>
              {onFetchAIDefinition ? (
                <button
                  type="button"
                  className="wb-btn-primary mt-2 py-1 text-xs"
                  disabled={busy}
                  onClick={() => void onFetchAIDefinition()}
                >
                  使用 AI 获取释义
                </button>
              ) : null}
            </div>
          )
        ) : (
          <button type="button" className="wb-btn-ghost w-full" onClick={() => setRevealed(true)}>
            显示释义
          </button>
        )}
      </div>

      {word.example && revealed ? (
        <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs italic text-slate-500">
          {word.example}
        </p>
      ) : null}

      {coaching && onCoachFinished ? (
        <SentenceCoach
          word={word}
          onFinished={(grade) => {
            setCoaching(false);
            onCoachFinished(grade);
          }}
          onCancel={() => setCoaching(false)}
        />
      ) : (
        <div className="mt-4 space-y-2">
          {revealed ? (
            <>
              <div className="grid grid-cols-3 gap-2">
                {([3, 4, 5] as ReviewQuality[]).map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={busy}
                    className="wb-btn-ghost flex-col py-1.5"
                    onClick={() => onRecall(q)}
                  >
                    <span className="text-xs font-semibold">{QUALITY_LABELS[q]}</span>
                    <span className="text-[11px] text-slate-400">{formatInterval(intervals[q])}</span>
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {([0, 1, 2] as ReviewQuality[]).map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={busy}
                    className="wb-btn-ghost flex-col py-1.5 text-red-600"
                    onClick={() => onRecall(q)}
                  >
                    <span className="text-xs font-semibold">{QUALITY_LABELS[q]}</span>
                    <span className="text-[11px] text-slate-400">{formatInterval(intervals[q])}</span>
                  </button>
                ))}
              </div>
            </>
          ) : null}
          <div className="flex gap-2">
            {onCoachFinished ? (
              <button
                type="button"
                className="wb-btn-primary flex-1"
                onClick={() => setCoaching(true)}
                disabled={busy}
              >
                造句复习（LLM）
              </button>
            ) : null}
            {onSkip ? (
              <button type="button" className="wb-btn-ghost shrink-0" disabled={busy} onClick={onSkip}>
                跳过
              </button>
            ) : null}
          </div>
        </div>
      )}
    </section>
  );
}

export default WordCard;
