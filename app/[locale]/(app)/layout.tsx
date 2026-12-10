import { redirect } from 'next/navigation';
import { AppShell } from '@/components/layout/AppShell';
import { isTemporaryAuthError } from '@/lib/supabase/auth-errors';
import { getRequestAuth } from '@/lib/supabase/request-auth';
import { getProfile } from '@/lib/supabase/queries';
import { getTeacherGroups } from '@/lib/supabase/queries/teacher';
import { isPilotTopicsOnly } from '@/lib/learning/feature-flag';
import { isLocalMode } from '@/lib/data-mode';
import { localProfile } from '@/lib/local/profile';
import { readLocalState } from '@/lib/local/store';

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

  const { user, error } = await getRequestAuth();
  if (!user) {
    if (isTemporaryAuthError(error)) throw new Error('Authentication is temporarily unavailable');
    redirect(`/${locale}/login`);
  }
  const [profile, groups] = await Promise.all([getProfile(), getTeacherGroups()]);
  const isTeacher = 'data' in groups && groups.data.groups.length > 0;

  // Жёсткий гейт на онбординг — только при СУЩЕСТВУЮЩЕМ профиле: если профиль
  // ещё не создан триггером (null), редирект сюда же зациклился бы.
  if (profile && !profile.second_subject && !isTeacher) {
    redirect(`/${locale}/onboarding`);
  }

  return (
    <AppShell profile={profile} email={user.email ?? null} isTeacher={isTeacher} topicsOnly={isPilotTopicsOnly()}>
      {children}
    </AppShell>
  );
}
