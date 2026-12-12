'use client';

import { useEffect, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { PracticeSection } from '@/components/lessons/PracticeSection';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/routing';
import type { LessonLabels } from '@/components/lessons/labels';
import type { ResolvedQuestion } from '@/lib/lessons/catalog';
import { EMPTY_PROGRESS, isTopicClosed, type LessonProgress } from '@/lib/lessons/progress';
import { TutorPanel } from './TutorPanel';
import { bankProgressKey, loadBankProgress, type LegacyBankAnswer } from '@/lib/problems/browser-progress';

export function TopicPractice({
  topicKey,
  legacyAnswers,
  topic,
  setIndex,
  availableSets,
  problems,
  labels,
  activityUrl,
  tutorEnabled = false,
}: {
  topicKey: string;
  legacyAnswers: LegacyBankAnswer[];
  topic: string;
  setIndex: number;
  availableSets: number;
  problems: ResolvedQuestion[];
  labels: LessonLabels['practice'];
  activityUrl?: string;
  /** Показывать ИИ-репетитора (включается на сервере флагом NEXT_PUBLIC_AI_TUTOR_ENABLED). */
  tutorEnabled?: boolean;
}) {
  const t = useTranslations('problems');
  const [savedProgress, setProgress] = useState<LessonProgress | null>(null);
  const progress = savedProgress ?? EMPTY_PROGRESS;

  useEffect(() => {
    try {
      setProgress(loadBankProgress(window.localStorage, topicKey, legacyAnswers));
    } catch {
      setProgress(EMPTY_PROGRESS);
    }
  }, [topicKey, legacyAnswers]);

  const onAnswer = (id: string, index: number) => {
    if (savedProgress === null || savedProgress.answers[id] !== undefined) return;
    let latest = savedProgress;
    try {
      latest = loadBankProgress(window.localStorage, topicKey, legacyAnswers);
    } catch {
      /* Keep the visible progress when storage is unavailable. */
    }
    const alreadyAnswered = { ...savedProgress.answers, ...latest.answers };
    if (alreadyAnswered[id] !== undefined) {
      setProgress({ ...latest, answers: alreadyAnswered });
      return;
    }
    const next = { ...latest, answers: { ...alreadyAnswered, [id]: index } };
    setProgress(next);
    try {
      window.localStorage.setItem(bankProgressKey(topicKey), JSON.stringify(next));
    } catch {
      /* Progress remains available on this page. */
    }
    if (activityUrl) {
      void fetch(activityUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'problem' }) }).catch(() => {});
    }
  };

  const setHref = (index: number) => ({
    pathname: '/problems/[topic]' as const,
    params: { topic },
    query: { set: String(index) },
  });
  const nextSet = setIndex + 1 < availableSets ? setHref(setIndex + 1) : null;
  const showNextShortcut = nextSet && !isTopicClosed(problems, progress);

  return (
    <>
      <PracticeSection
        problems={problems}
        progress={progress}
        ready={savedProgress !== null}
        onAnswer={onAnswer}
        labels={labels}
        renderBelow={
          tutorEnabled ? (q, selected) => <TutorPanel key={q.id} problemId={q.id} answered={selected !== undefined} answer={selected} /> : undefined
        }
        completionAction={
          <Button asChild className="min-h-11 w-full sm:w-auto">
            <Link href={nextSet ?? '/problems'}>
              {t(nextSet ? 'nextSet' : 'backToTopics')}
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </Button>
        }
      />
      {(setIndex > 0 || showNextShortcut) && (
        <nav aria-label={t('setNavigation')} className="flex flex-wrap items-center gap-2.5">
          {setIndex > 0 && (
            <Button asChild variant="outline" className="min-h-11">
              <Link href={setHref(setIndex - 1)}>
                <ChevronLeft className="size-4" aria-hidden />
                {t('prevSet')}
              </Link>
            </Button>
          )}
          {showNextShortcut && (
            <Button asChild variant="outline" className="ml-auto min-h-11">
              <Link href={nextSet}>
                {t('nextSet')}
                <ChevronRight className="size-4" aria-hidden />
              </Link>
            </Button>
          )}
        </nav>
      )}
    </>
  );
}
