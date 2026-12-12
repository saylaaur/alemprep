'use client';

import { useState, useTransition } from 'react';
import { Sparkles } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { MathText } from '@/components/math/MathText';
import { Button } from '@/components/ui/button';
import { askTutor, type AskTutorResult } from '@/lib/tutor/actions';
import { TUTOR_MAX_QUESTION_LENGTH, type TutorMode } from '@/lib/tutor/modes';
import { AI_DAILY_LIMIT } from '@/lib/assistant';

type Turn = { who: 'student' | 'tutor'; text: string };

/**
 * ИИ-репетитор под задачей банка: подсказка до ответа, разбор после,
 * «объясни проще» и свой вопрос. Диалог живёт на странице (не сохраняется).
 */
export function TutorPanel({ problemId, answered, answer }: { problemId: string; answered: boolean; answer: number | undefined }) {
  const t = useTranslations('problems');
  const tp = useTranslations('practice');
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [remaining, setRemaining] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const errorText = (r: Extract<AskTutorResult, { ok: false }>['error']) =>
    ({
      unauthenticated: t('tutorSignIn'),
      'daily-limit': tp('assistantLimitReached'),
      'global-limit': tp('assistantGlobalLimit'),
      'invalid-input': tp('assistantInvalidQuestion'),
      unavailable: t('tutorUnavailable'),
      'not-found': t('tutorUnavailable'),
      'model-error': tp('assistantError'),
    })[r];

  const ask = (mode: TutorMode, question?: string) => {
    if (pending) return;
    setError(null);
    const label = mode === 'ask' ? (question ?? '') : { hint: tp('assistantHint'), explain: t('tutorExplain'), simpler: tp('assistantSimpler') }[mode];
    setTurns((prev) => [...prev, { who: 'student', text: label }]);
    startTransition(async () => {
      const res = await askTutor({ problemId, mode, locale, answered, answer, question });
      if (res.ok) {
        setTurns((prev) => [...prev, { who: 'tutor', text: res.answer }]);
        setRemaining(res.remaining);
      } else {
        setTurns((prev) => prev.slice(0, -1));
        setError(errorText(res.error));
        if (res.error === 'daily-limit') setRemaining(0);
      }
    });
  };

  const submit = () => {
    const q = input.trim();
    if (!q || q.length > TUTOR_MAX_QUESTION_LENGTH) {
      setError(tp('assistantInvalidQuestion'));
      return;
    }
    setInput('');
    ask('ask', q);
  };

  if (!open) {
    return (
      <Button variant="outline" onClick={() => setOpen(true)} className="mt-4 min-h-11 gap-2">
        <Sparkles className="size-4 text-primary" aria-hidden />
        {t('tutorOpen')}
      </Button>
    );
  }

  return (
    <section aria-label={t('tutorTitle')} className="mt-4 rounded-2xl border border-primary/20 bg-primary/5 p-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Sparkles className="size-4 text-primary" aria-hidden />
          {t('tutorTitle')}
        </h3>
        {remaining !== null && <span className="text-xs text-muted-foreground">{tp('assistantRemaining', { remaining, limit: AI_DAILY_LIMIT })}</span>}
      </div>

      {turns.length > 0 && (
        <div className="mt-3 space-y-3" aria-live="polite">
          {turns.map((turn, i) =>
            turn.who === 'student' ? (
              <p key={i} className="text-sm text-muted-foreground">
                <span className="font-medium text-foreground">{tp('assistantYouLabel')}:</span> {turn.text}
              </p>
            ) : (
              <div key={i} className="space-y-2 whitespace-pre-line rounded-xl bg-card p-3 text-sm leading-relaxed">
                <MathText text={turn.text} />
              </div>
            ),
          )}
        </div>
      )}
      {pending && <p className="mt-3 text-sm text-muted-foreground">{tp('assistantLoading')}</p>}
      {error && <p className="mt-3 text-sm text-destructive">{error}</p>}

      <div className="mt-3 flex flex-wrap gap-2">
        {!answered && (
          <Button size="sm" variant="secondary" disabled={pending} onClick={() => ask('hint')}>
            {tp('assistantHint')}
          </Button>
        )}
        {answered && (
          <Button size="sm" variant="secondary" disabled={pending} onClick={() => ask('explain')}>
            {t('tutorExplain')}
          </Button>
        )}
        <Button size="sm" variant="secondary" disabled={pending} onClick={() => ask('simpler')}>
          {tp('assistantSimpler')}
        </Button>
      </div>

      <form
        className="mt-3 flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <input
          value={input}
          onChange={(event) => setInput(event.target.value)}
          maxLength={TUTOR_MAX_QUESTION_LENGTH}
          placeholder={tp('assistantAskPlaceholder')}
          aria-label={tp('assistantAskPlaceholder')}
          className="min-h-11 min-w-0 flex-1 rounded-xl border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <Button type="submit" size="sm" className="min-h-11" disabled={pending || !input.trim()}>
          {tp('assistantAskSubmit')}
        </Button>
      </form>
    </section>
  );
}
