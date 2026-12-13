import { redirect, RedirectType } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { createClient } from '@/lib/supabase/server';
import { getProfile } from '@/lib/supabase/queries';
import { updateProfileSettings } from '@/lib/supabase/profile-actions';
import { OnboardingWizard } from '@/components/onboarding/OnboardingWizard';
import { isLearningEnabled, isPilotTopicsOnly } from '@/lib/learning/feature-flag';
import { parseInvitePracticeTopic } from '@/lib/pilot/invite-link';
import { getAvailableMathPracticeTopics } from '@/lib/server/class-practice';

export default async function OnboardingPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ classTopic?: string | string[] }>;
}) {
  const [{ locale }, { classTopic }] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const requestedTopic = parseInvitePracticeTopic(classTopic);
  const practiceLocale = locale === 'kk' ? 'kk' : 'ru';

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/${locale}/login`);

  const profile = await getProfile();
  if (profile?.second_subject && !requestedTopic) redirect(`/${locale}/dashboard`);

  const availableTopics = await getAvailableMathPracticeTopics(practiceLocale);
  const practiceTopic = isLearningEnabled()
    ? availableTopics.find((topic) => topic.slug === requestedTopic)?.slug
    : undefined;
  if (profile?.second_subject) {
    if (practiceTopic) redirect(`/${locale}/practice/topic/${practiceTopic}`);
    redirect(`/${locale}/subjects`);
  }

  const firstTopic = practiceTopic ?? availableTopics[0]?.slug;
  const firstPracticePath = firstTopic
    ? `/${practiceLocale}/practice/topic/${encodeURIComponent(firstTopic)}`
    : `/${practiceLocale}/subjects`;

  async function startPractice(secondSubject: string) {
    'use server';
    if (typeof secondSubject !== 'string') return { ok: false } as const;
    try {
      const result = await updateProfileSettings({ secondSubject });
      if (!result.ok) return { ok: false } as const;
    } catch {
      return { ok: false } as const;
    }
    redirect(firstPracticePath, RedirectType.replace);
  }

  return (
    <OnboardingWizard
      startPracticeAction={startPractice}
      topicsOnly={isPilotTopicsOnly() || Boolean(requestedTopic)}
      practiceTopic={practiceTopic}
    />
  );
}
