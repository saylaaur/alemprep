import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageHeader } from '@/components/layout/PageHeader';
import { AttendanceEditor } from '@/components/tutoring/AttendanceEditor';
import { Link } from '@/i18n/routing';
import { isTemporaryAuthError } from '@/lib/supabase/auth-errors';
import { getRequestAuth } from '@/lib/supabase/request-auth';
import { isTutorPilotEnabled } from '@/lib/tutoring/access';
import { lessonAttendance } from '@/lib/tutoring/attendance';
import { tutorLocale } from '@/lib/tutoring/contracts';

export const dynamic = 'force-dynamic';

export default async function LessonAttendancePage({ params }: { params: Promise<{ locale: string; lessonId: string }> }) {
  const { locale, lessonId } = await params;
  if (!isTutorPilotEnabled() || !tutorLocale.safeParse(locale).success || !z.uuid().safeParse(lessonId).success) notFound();
  setRequestLocale(locale);
  const [auth, t, format] = await Promise.all([getRequestAuth(), getTranslations('tutoring.attendance'), getFormatter()]);
  if (isTemporaryAuthError(auth.error)) throw new Error('Authentication is temporarily unavailable');
  if (!auth.user) notFound();
  const { data, error } = await auth.client.rpc('tutor_attendance_lesson_v1', { target_lesson: lessonId });
  if (error) throw new Error('Lesson attendance is temporarily unavailable');
  if (data === null) notFound();
  const lesson = lessonAttendance.parse(data);
  const date = format.dateTime(new Date(lesson.startsAt), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Almaty' });
  return <>
    <PageHeader title={lesson.title} subtitle={`${t('title')} · ${date}`} />
    <div className="mx-auto grid max-w-4xl gap-4 p-4 sm:p-6">
      <Link href={{ pathname: '/tutoring/groups/[groupId]/attendance', params: { groupId: lesson.groupId } }}
        className="w-fit text-sm font-medium text-primary hover:underline">← {t('title')}</Link>
      <AttendanceEditor key={lessonId} lessonId={lessonId} revision={lesson.revision} students={lesson.students} />
    </div>
  </>;
}
