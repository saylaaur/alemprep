import { getTranslations, setRequestLocale } from 'next-intl/server';
import {
  getSubjectsWithCounts,
  getDiagnosticBaseline,
  displayName,
} from '@/lib/supabase/queries';
import { getAppShellContext } from '@/lib/supabase/queries/app-shell';
import { getTodayActivity } from '@/lib/supabase/queries/today';
import { isPilotTopicsOnly } from '@/lib/learning/feature-flag';
import { TodayView } from '@/components/today/TodayView';
import { getBookReviewsToday } from '@/lib/supabase/queries/books';
import { isContentEnabled, isLocalMode } from '@/lib/data-mode';
import { localGamification, localProfile } from '@/lib/local/profile';
import { DAILY_LESSON_GOAL, activityOn } from '@/lib/local/activity';
import { readLocalState } from '@/lib/local/store';
import { localDateStr } from '@/lib/streak';
import type { Locale } from '@/types/db';

export default async function DashboardPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const l = locale as Locale;

  // План, пробник и еженедельный тест — только после онбординга и не на пилоте «только темы».
  // Без базы нет ни попыток, ни диагностики: показываем только кольца, цитату и дни до ЕНТ.
  const local = isLocalMode();
  const today = localDateStr();
  const localState = local ? await readLocalState() : null;
  const profile = localState ? localProfile(localState, today) : (await getAppShellContext()).profile;
  const userId = profile?.id;
  const topicsOnly = isPilotTopicsOnly();
  const contentEnabled = isContentEnabled(topicsOnly);
  const withPlan = !local && Boolean(profile?.second_subject) && !topicsOnly;

  const [tDash, g, subjects, baseline, books] = await Promise.all([
    getTranslations('dashboard'),
    localState ? localGamification(localState, today) : profile ? getTodayActivity(profile, today) : null,
    local ? Promise.resolve([]) : getSubjectsWithCounts(l),
    userId && withPlan ? getDiagnosticBaseline(userId) : Promise.resolve(null),
    userId && contentEnabled ? getBookReviewsToday(userId, l).catch(() => null) : Promise.resolve(null),
  ]);

  return (
    <TodayView
      locale={l}
      today={today}
      name={displayName(profile) ?? tDash('defaultName')}
      dailyGoal={profile?.daily_goal ?? null}
      examDate={profile?.exam_date ?? null}
      targetScore={profile?.target_score ?? null}
      baselineScore={baseline?.score ?? null}
      g={g}
      lessons={localState ? { done: Math.min(activityOn(localState, today).lessons, DAILY_LESSON_GOAL), total: DAILY_LESSON_GOAL } : null}
      local={local}
      hasPracticeTopics={subjects.some((subject) => subject.question_count > 0)}
      books={books}
    />
  );
}
