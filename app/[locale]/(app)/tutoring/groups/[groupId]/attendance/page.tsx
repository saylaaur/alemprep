import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageHeader } from '@/components/layout/PageHeader';
import { Link } from '@/i18n/routing';
import { isTemporaryAuthError } from '@/lib/supabase/auth-errors';
import { getRequestAuth } from '@/lib/supabase/request-auth';
import { isTutorPilotEnabled } from '@/lib/tutoring/access';
import { groupAttendance } from '@/lib/tutoring/attendance';
import { tutorLocale } from '@/lib/tutoring/contracts';

export const dynamic = 'force-dynamic';

export default async function AttendanceHistoryPage({ params }: { params: Promise<{ locale: string; groupId: string }> }) {
  const { locale, groupId } = await params;
  if (!isTutorPilotEnabled() || !tutorLocale.safeParse(locale).success || !z.uuid().safeParse(groupId).success) notFound();
  setRequestLocale(locale);
  const [auth, t, format] = await Promise.all([getRequestAuth(), getTranslations('tutoring.attendance'), getFormatter()]);
  if (isTemporaryAuthError(auth.error)) throw new Error('Authentication is temporarily unavailable');
  if (!auth.user) notFound();
  const { data, error } = await auth.client.rpc('tutor_attendance_group_v1', { target_group: groupId });
  if (error) throw new Error('Tutor attendance is temporarily unavailable');
  if (data === null) notFound();
  const group = groupAttendance.parse(data);
  return <>
    <PageHeader title={t(group.managed ? 'title' : 'personalTitle')} subtitle={group.name} />
    <div className="mx-auto grid max-w-4xl gap-4 p-4 sm:p-6">
      <Link href="/tutoring" className="w-fit text-sm font-medium text-primary hover:underline">← {t('back')}</Link>
      {group.lessons.length === 0 ? <p className="rounded-2xl border bg-card p-5">{t('emptyLessons')}</p> : (
        <ul className="grid gap-3">
          {group.lessons.map((lesson) => {
            const details = <span className="min-w-0">
              <span className="block break-words font-medium">{lesson.title}</span>
              <time className="text-sm text-muted-foreground" dateTime={lesson.startsAt}>
                {format.dateTime(new Date(lesson.startsAt), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Almaty' })}
              </time>
            </span>;
            return <li key={lesson.id} className="rounded-2xl border bg-card">
              {group.managed && lesson.totals ? (
                <Link href={{ pathname: '/tutoring/lessons/[lessonId]/attendance', params: { lessonId: lesson.id } }}
                  prefetch={false} className="flex flex-wrap items-center justify-between gap-2 p-4 hover:text-primary">
                  {details}
                  <span className="text-sm text-muted-foreground">{t('totals', lesson.totals)}</span>
                </Link>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 p-4">
                  {details}
                  {lesson.ownStatus && <span className="text-sm text-muted-foreground">{t(`status.${lesson.ownStatus}`)}</span>}
                </div>
              )}
            </li>;
          })}
        </ul>
      )}
    </div>
  </>;
}
