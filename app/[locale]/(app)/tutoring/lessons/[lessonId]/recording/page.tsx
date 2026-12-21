import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageHeader } from '@/components/layout/PageHeader';
import { PrivateRecordingPlayer } from '@/components/tutoring/recording/PrivateRecordingPlayer';
import { RecordingUploader } from '@/components/tutoring/recording/RecordingUploader';
import { Link } from '@/i18n/routing';
import { isTemporaryAuthError } from '@/lib/supabase/auth-errors';
import { getRequestAuth } from '@/lib/supabase/request-auth';
import { isTutorPilotEnabled } from '@/lib/tutoring/access';
import { tutorLocale } from '@/lib/tutoring/contracts';
import { recordingSizeLimit } from '@/lib/tutoring/recording-config';
import { recordingLesson } from '@/lib/tutoring/recordings';

export const dynamic = 'force-dynamic';

export default async function LessonRecordingPage({ params }: { params: Promise<{ locale: string; lessonId: string }> }) {
  const { locale, lessonId } = await params;
  if (!isTutorPilotEnabled() || !tutorLocale.safeParse(locale).success || !z.uuid().safeParse(lessonId).success) notFound();
  setRequestLocale(locale);
  const [auth, t] = await Promise.all([getRequestAuth(), getTranslations('tutoring.recording')]);
  if (isTemporaryAuthError(auth.error)) throw new Error('Authentication is temporarily unavailable');
  if (!auth.user) notFound();
  const { data, error } = await auth.client.rpc('tutor_recording_lesson_v1', { target_lesson: lessonId });
  if (error) throw new Error('Lesson recording is temporarily unavailable');
  if (data === null) notFound();
  const lesson = recordingLesson.parse(data);

  return <>
    <PageHeader title={lesson.title} subtitle={t('video')} />
    <div className="mx-auto grid max-w-4xl gap-4 p-4 sm:p-6">
      <Link href={{ pathname: '/tutoring/groups/[groupId]/recordings', params: { groupId: lesson.groupId } }}
        className="w-fit text-sm font-medium text-primary hover:underline">← {t('title')}</Link>
      {lesson.state === 'published' && <PrivateRecordingPlayer lessonId={lessonId} />}
      {lesson.managed && (lesson.canUpload || lesson.state !== 'empty') && <RecordingUploader key={lessonId}
        lessonId={lessonId} canUpload={lesson.canUpload} state={lesson.state} limit={recordingSizeLimit()} />}
    </div>
  </>;
}
