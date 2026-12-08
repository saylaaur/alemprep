'use client';

import { useId, useState, type Ref } from 'react';
import { Check, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MathText } from '@/components/math/MathText';
import { cn } from '@/lib/utils';
import type { ResolvedQuestion } from '@/lib/lessons/catalog';
import { MATCH_BASE } from '@/lib/lessons/shuffle';
import type { LessonLabels } from './labels';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

const LEVEL_STYLE = {
  easy: 'bg-success/15 text-success',
  medium: 'bg-warning/15 text-warning',
  hard: 'bg-destructive/15 text-destructive',
} as const;

export type MatchDraft = [first?: number, second?: number];

export function encodeMatchDraft([first, second]: MatchDraft): number | undefined {
  if (first === undefined || second === undefined) return undefined;
  return first + MATCH_BASE * second;
}

/**
 * Один вопрос. revealed=true — показываем верный ответ и разбор (тренировка);
 * в пробнике revealed=false до самого конца, виден только выбранный вариант.
 * q.multi — несколько верных: ученик отмечает варианты и жмёт «Проверить»; ответ и q.correct — битовые маски.
 * q.context — общее условие контекстного блока, показывается над вопросом.
 * q.rows — две строки задания на соответствие.
 */
export function QuestionCard({
  q,
  selected,
  revealed,
  onSelect,
  optionDraft,
  matchDraft,
  feedbackRef,
  levelLabels,
  heading,
  solutionLabel,
  rightLabel,
  wrongLabel,
  disabled,
  checkLabel = 'OK',
  multiHint,
  matchHint,
}: {
  q: ResolvedQuestion;
  selected: number | undefined;
  revealed: boolean;
  onSelect?: (index: number) => void;
  optionDraft?: { value: number | undefined; onChoose: (index: number) => void };
  matchDraft?: { value: MatchDraft; onChoose: (row: number, index: number) => void };
  feedbackRef?: Ref<HTMLDivElement>;
  levelLabels?: LessonLabels['practice']['levels'];
  heading: string;
  solutionLabel: string;
  rightLabel: string;
  wrongLabel: string;
  disabled?: boolean;
  checkLabel?: string;
  multiHint?: string;
  matchHint?: string;
}) {
  const [draft, setDraft] = useState(0);
  const [localMatches, setLocalMatches] = useState<MatchDraft>([]);
  const matchId = useId();
  const answered = selected !== undefined;
  const isRight = answered && selected === q.correct;
  const multi = q.multi === true;
  const bit = (i: number) => 1 << i;
  const choice = selected ?? optionDraft?.value;
  const matches = answered
    ? [selected % MATCH_BASE, Math.floor(selected / MATCH_BASE)]
    : matchDraft?.value ?? localMatches;
  const correctMatches = [q.correct % MATCH_BASE, Math.floor(q.correct / MATCH_BASE)];
  const localMatchAnswer = encodeMatchDraft(localMatches);
  const choose = (index: number) => {
    if (optionDraft) optionDraft.onChoose(index);
    else if (!multi) onSelect?.(index);
    else if (!answered) setDraft((value) => value ^ bit(index));
  };
  const chooseMatch = (row: number, index: number) => {
    if (matchDraft) matchDraft.onChoose(row, index);
    else setLocalMatches(([first, second]) => row === 0 ? [index, second] : [first, index]);
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-muted-foreground">
        <span>{heading}</span>
        {levelLabels && <span className={cn('rounded-full px-2.5 py-0.5 text-xs font-semibold', LEVEL_STYLE[q.level])}>{levelLabels[q.level]}</span>}
      </div>
      {q.context && (
        <div className="mt-2 rounded-2xl bg-muted/60 p-3.5 text-[15px] leading-relaxed">
          <MathText text={q.context} />
        </div>
      )}
      <p className="mt-2 text-balance text-[17px] font-medium leading-snug sm:text-lg">
        <MathText text={q.question} />
      </p>
      {q.figure && <Figure svg={q.figure} />}
      {multi && multiHint && !answered && <p className="mt-1 text-sm text-muted-foreground">{multiHint}</p>}

      {q.rows ? (
        <>
          {matchHint && !answered && <p className="mt-1 text-sm text-muted-foreground">{matchHint}</p>}
          <ul className="mt-4 grid gap-1.5 rounded-2xl border border-border bg-card/70 p-3 backdrop-blur-xl">
            {q.options.map((option, index) => (
              <li key={index} className="flex items-center gap-3 text-[15px]">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold text-muted-foreground">{LETTERS[index]}</span>
                <span id={`${matchId}-option-${index}`} className="min-w-0 flex-1">
                  <MathText text={option} />
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-3 grid gap-2">
            {q.rows.map((row, rowIndex) => (
              <div key={rowIndex} className="rounded-2xl border border-border bg-card/70 p-3 backdrop-blur-xl">
                <div id={`${matchId}-row-${rowIndex}`} className="text-[15px]">
                  <span className="mr-2 font-semibold text-muted-foreground">{rowIndex + 1})</span>
                  <MathText text={row} />
                </div>
                <div
                  role="group"
                  aria-labelledby={`${matchId}-row-${rowIndex}`}
                  data-practice-match-row={rowIndex + 1}
                  className="mt-2 flex flex-wrap gap-1.5"
                >
                  {q.options.map((_, index) => {
                    const chosen = matches[rowIndex] === index;
                    const right = revealed && answered && index === correctMatches[rowIndex];
                    const bad = revealed && answered && chosen && !right;
                    const result = right ? rightLabel : bad ? wrongLabel : undefined;
                    return (
                      <button
                        key={index}
                        type="button"
                        data-sound="off"
                        data-practice-option={matchDraft ? true : undefined}
                        aria-pressed={chosen}
                        aria-describedby={`${matchId}-option-${index}`}
                        disabled={disabled || answered}
                        onClick={() => chooseMatch(rowIndex, index)}
                        className={cn(
                          'relative flex size-11 items-center justify-center rounded-xl border text-sm font-bold transition-colors disabled:pointer-events-none',
                          'focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring/25',
                          right && 'border-success bg-success text-success-foreground',
                          bad && 'border-destructive bg-destructive text-destructive-foreground',
                          !right && !bad && (chosen ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-muted text-muted-foreground hover:border-primary/50'),
                        )}
                      >
                        {LETTERS[index]}
                        {result && <span className="sr-only"> {result}</span>}
                        {right && <Check className="absolute right-0.5 top-0.5 size-3" aria-hidden />}
                        {bad && <X className="absolute right-0.5 top-0.5 size-3" aria-hidden />}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          {!answered && !matchDraft && (
            <Button
              className="mt-3"
              onClick={() => { if (localMatchAnswer !== undefined) onSelect?.(localMatchAnswer); }}
              disabled={disabled || localMatchAnswer === undefined}
            >
              {checkLabel}
            </Button>
          )}
        </>
      ) : (
        <div className="mt-4 grid gap-2" role="group">
          {q.options.map((opt, i) => {
            const isCorrect = multi ? (q.correct & bit(i)) !== 0 : i === q.correct;
            const chosen = multi ? ((choice ?? draft) & bit(i)) !== 0 : choice === i;
            const right = revealed && answered && isCorrect;
            const bad = revealed && answered && chosen && !isCorrect;
            return (
              <button
                key={i}
                type="button"
                data-sound="off"
                data-practice-option={optionDraft ? true : undefined}
                disabled={disabled || (revealed && answered)}
                onClick={() => choose(i)}
                aria-pressed={chosen}
                className={cn(
                  'flex w-full items-center gap-3 rounded-2xl border px-3.5 py-3 text-left text-[15px] transition-[transform,background-color,border-color,opacity] duration-150 ease-apple active:scale-[0.985] disabled:pointer-events-none',
                  'focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring/25',
                  !answered && !chosen && 'border-border bg-card/70 backdrop-blur-xl hover:border-primary/50 hover:bg-accent',
                  !answered && chosen && 'border-primary bg-primary/10',
                  !revealed && chosen && 'border-primary bg-primary/10',
                  !revealed && answered && !chosen && 'border-border bg-card/70 backdrop-blur-xl hover:border-primary/50 hover:bg-accent',
                  right && 'border-success bg-success/10',
                  bad && 'border-destructive bg-destructive/10',
                  revealed && answered && !right && !bad && 'border-border bg-card/70 backdrop-blur-xl opacity-55'
                )}
              >
                <span
                  className={cn(
                    'flex h-7 w-7 shrink-0 items-center justify-center text-xs font-bold',
                    multi ? 'rounded-lg' : 'rounded-full',
                    right ? 'bg-success text-success-foreground' : bad ? 'bg-destructive text-destructive-foreground' : chosen ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'
                  )}
                >
                  {right ? <Check className="h-4 w-4" /> : bad ? <X className="h-4 w-4" /> : LETTERS[i]}
                </span>
                <span className="min-w-0 flex-1">
                  <MathText text={opt} />
                </span>
              </button>
            );
          })}
        </div>
      )}

      {multi && !answered && !optionDraft && (
        <Button className="mt-3" onClick={() => onSelect?.(draft)} disabled={disabled || draft === 0}>
          {checkLabel}
        </Button>
      )}

      {revealed && answered && (
        <div
          role="status"
          ref={feedbackRef}
          tabIndex={feedbackRef ? -1 : undefined}
          className={cn('mt-4 scroll-mt-24 scroll-mb-28 animate-fade-in rounded-2xl p-4 text-[15px] leading-relaxed', isRight ? 'bg-success/10' : 'bg-destructive/10')}
        >
          <div className={cn('mb-1 text-sm font-semibold', isRight ? 'text-success' : 'text-destructive')}>{isRight ? rightLabel : wrongLabel}</div>
          <div className="text-xs font-semibold uppercase tracking-[0.06em] text-muted-foreground">{solutionLabel}</div>
          <p className="mt-1">
            <MathText text={q.solution} />
          </p>
        </div>
      )}
    </div>
  );
}

function Figure({ svg }: { svg: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- generated SVG is displayed as a static image
    <img
      src={`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`}
      alt=""
      className="mt-3 block h-auto max-h-60 w-full max-w-sm rounded-2xl border border-border bg-white object-contain"
    />
  );
}
