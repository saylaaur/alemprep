import { redirect } from 'next/navigation';
import { AppShell } from '@/components/layout/AppShell';
import { isTemporaryAuthError } from '@/lib/supabase/auth-errors';
import { getRequestAuth } from '@/lib/supabase/request-auth';
import { getAppShellContext } from '@/lib/supabase/queries/app-shell';
import { isPilotTopicsOnly } from '@/lib/learning/feature-flag';
import { isLocalMode } from '@/lib/data-mode';
import { localProfile } from '@/lib/local/profile';
import { readLocalState } from '@/lib/local/store';
import { isTutorPilotEnabled } from '@/lib/tutoring/access';

export default async function AppLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;

  // Без базы: вход не нужен, профиль берётся из настроек в браузере.
  if (isLocalMode()) {
    return (
      <AppShell profile={localProfile(await readLocalState())} email={null} isTeacher={false} topicsOnly>
        {children}
      </AppShell>
    );
  }

  const [{ user, error }, { profile, isTeacher }] = await Promise.all([
    getRequestAuth(),
    getAppShellContext(),
  ]);
  if (!user) {
    if (isTemporaryAuthError(error)) throw new Error('Authentication is temporarily unavailable');
    redirect(`/${locale}/login`);
  }

  // Жёсткий гейт на онбординг — только при СУЩЕСТВУЮЩЕМ профиле: если профиль
  // ещё не создан триггером (null), редирект сюда же зациклился бы.
  if (profile && !profile.second_subject && !isTeacher) {
    redirect(`/${locale}/onboarding`);
  }

  return (
    <AppShell profile={profile} email={user.email ?? null} isTeacher={isTeacher} topicsOnly={isPilotTopicsOnly()} tutorPilot={isTutorPilotEnabled()}>
      {children}
    </AppShell>
  );
}
