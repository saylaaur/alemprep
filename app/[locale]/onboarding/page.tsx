import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { createClient } from '@/lib/supabase/server';
import { getProfile } from '@/lib/supabase/queries';
import { OnboardingWizard } from '@/components/onboarding/OnboardingWizard';
import { isPilotTopicsOnly } from '@/lib/learning/feature-flag';
import { parseInvitePracticeTopic } from '@/lib/pilot/invite-link';
import { getClassPracticeTopics } from '@/lib/server/class-practice';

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

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/${locale}/login`);

  const [profile, availableTopics] = await Promise.all([
    getProfile(),
    requestedTopic ? getClassPracticeTopics(locale === 'kk' ? 'kk' : 'ru') : [],
  ]);
  const practiceTopic = availableTopics.find((topic) => topic.slug === requestedTopic)?.slug;
  if (profile?.second_subject) {
    if (practiceTopic) redirect(`/${locale}/practice/topic/${practiceTopic}`);
    redirect(`/${locale}/${requestedTopic ? 'subjects' : 'dashboard'}`);
  }

  return <OnboardingWizard topicsOnly={isPilotTopicsOnly() || Boolean(requestedTopic)} practiceTopic={practiceTopic} />;
}
