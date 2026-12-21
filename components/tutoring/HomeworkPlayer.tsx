'use client';

import { useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { ContentBlocks } from '@/components/content/ContentBlocks';
import { QuestionStem } from '@/components/content/QuestionStem';
import { QuestionAnswerInput } from '@/components/practice/QuestionAnswerInput';
import { Button } from '@/components/ui/button';
import type { PublicQuestion } from '@/lib/content/public-question';
import type { Answer } from '@/lib/learning/contracts';
import { hasCompleteAnswer } from '@/lib/learning/pending';
import { submitTutorHomework } from '@/lib/tutoring/homework-actions';
import type { HomeworkSubmission } from '@/lib/tutoring/homework-contracts';

export function HomeworkPlayer({ workId, questions }: { workId: string; questions: PublicQuestion[] }) {
  const t = useTranslations('tutoring.homework');
  const labels = useTranslations('trustedPractice');
  const input = useTranslations('practice');
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [result, setResult] = useState<HomeworkSubmission | null>(null);
  const [pending, startTransition] = useTransition();
  const complete = questions.every((question) => hasCompleteAnswer(question, answers[question.id] ?? null));

  if (result && 'receipt' in result) {
    return <p role="status" className="rounded-2xl border bg-card p-5 font-medium">
      {t('submitted')} · {t('score', { points: result.receipt.points, max: result.receipt.maxPoints })}
    </p>;
  }

  return <div className="grid gap-4">
    {questions.map((question, index) => <fieldset key={question.id} disabled={pending}
      lang={question.locale} className="min-w-0 space-y-4 rounded-2xl border bg-card p-5">
      <legend className="px-2 text-sm font-medium">{t('questionNumber', { number: index + 1 })}</legend>
      {question.context && <ContentBlocks blocks={question.context.blocks} />}
      <QuestionStem body={question.body} />
      <QuestionAnswerInput question={question} answer={answers[question.id] ?? null}
        onChange={(answer) => setAnswers((previous) => ({ ...previous, [question.id]: answer }))}
        labels={{
          matchingPlaceholder: input('matchingPlaceholder'),
          matchingSelectFor: (item) => labels('matchingSelectFor', { item }),
          multiGroup: labels('multiGroup'),
        }} />
    </fieldset>)}
    {result && 'error' in result && <p role="alert" className="text-sm">{t(`errors.${result.error}`)}</p>}
    <div className="flex flex-wrap items-center gap-3">
      <Button disabled={pending || !complete} onClick={() => startTransition(async () => {
        try {
          setResult(await submitTutorHomework(workId, answers));
        } catch {
          setResult({ error: 'unavailable' });
        }
      })}>{pending ? t('sending') : t('submit')}</Button>
      {!complete && <p className="text-sm text-muted-foreground">{t('answerAll')}</p>}
    </div>
  </div>;
}
