import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageHeader } from '@/components/layout/PageHeader';
import { Link } from '@/i18n/routing';
import { isTemporaryAuthError } from '@/lib/supabase/auth-errors';
import { getRequestAuth } from '@/lib/supabase/request-auth';
import { isTutorPilotEnabled } from '@/lib/tutoring/access';
import { tutorLocale } from '@/lib/tutoring/contracts';
import { groupRecordings } from '@/lib/tutoring/recordings';

export const dynamic = 'force-dynamic';

export default async function GroupRecordingsPage({ params }: { params: Promise<{ locale: string; groupId: string }> }) {
  const { locale, groupId } = await params;
  if (!isTutorPilotEnabled() || !tutorLocale.safeParse(locale).success || !z.uuid().safeParse(groupId).success) notFound();
  setRequestLocale(locale);
  const [auth, t, format] = await Promise.all([getRequestAuth(), getTranslations('tutoring.recording'), getFormatter()]);
  if (isTemporaryAuthError(auth.error)) throw new Error('Authentication is temporarily unavailable');
  if (!auth.user) notFound();
  const { data, error } = await auth.client.rpc('tutor_recordings_group_v1', { target_group: groupId });
  if (error) throw new Error('Lesson recordings are temporarily unavailable');
  if (data === null) notFound();
  const group = groupRecordings.parse(data);
  return <>
    <PageHeader title={t('title')} subtitle={group.name} />
    <div className="mx-auto grid max-w-4xl gap-4 p-4 sm:p-6">
      <Link href="/tutoring" className="w-fit text-sm font-medium text-primary hover:underline">← {t('backGroups')}</Link>
      {group.lessons.length === 0
        ? <p className="rounded-2xl border bg-card p-5">{t(group.managed ? 'noFinished' : 'noRecordings')}</p>
        : <ul className="grid gap-3">{group.lessons.map((lesson) => <li key={lesson.id}>
          <Link href={{ pathname: '/tutoring/lessons/[lessonId]/recording', params: { lessonId: lesson.id } }}
            prefetch={false} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-5 hover:border-primary">
            <span className="min-w-0">
              <span className="block break-words font-semibold">{lesson.title}</span>
              <time dateTime={lesson.startsAt} className="text-sm text-muted-foreground">
                {format.dateTime(new Date(lesson.startsAt), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Almaty' })}
              </time>
            </span>
            <span className="text-sm font-medium text-primary">{t(`state.${lesson.state}`)}</span>
          </Link>
        </li>)}</ul>}
    </div>
  </>;
}
