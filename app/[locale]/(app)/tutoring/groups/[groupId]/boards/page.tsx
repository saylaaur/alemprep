import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageHeader } from '@/components/layout/PageHeader';
import { Link } from '@/i18n/routing';
import { isTemporaryAuthError } from '@/lib/supabase/auth-errors';
import { getRequestAuth } from '@/lib/supabase/request-auth';
import { isTutorPilotEnabled } from '@/lib/tutoring/access';
import { boardArchive } from '@/lib/tutoring/board';
import { tutorLocale } from '@/lib/tutoring/contracts';

export const dynamic = 'force-dynamic';

export default async function TutorBoardArchivePage({ params }: {
  params: Promise<{ locale: string; groupId: string }>;
}) {
  const { locale, groupId } = await params;
  if (!isTutorPilotEnabled() || !tutorLocale.safeParse(locale).success || !z.uuid().safeParse(groupId).success) notFound();
  setRequestLocale(locale);
  const [auth, t, format] = await Promise.all([getRequestAuth(), getTranslations('tutoring.board'), getFormatter()]);
  if (isTemporaryAuthError(auth.error)) throw new Error('Authentication is temporarily unavailable');
  if (!auth.user) notFound();
  const { data, error } = await auth.client.rpc('tutor_board_archive_v1', { target_group: groupId });
  if (error) throw new Error('Tutor board archive is temporarily unavailable');
  if (data === null) notFound();
  const archive = boardArchive.parse(data);
  return <>
    <PageHeader title={t('archive')} subtitle={archive.groupName} />
    <div className="mx-auto grid max-w-4xl gap-4 p-4 sm:p-6">
      <Link href="/tutoring" className="w-fit text-sm font-medium text-primary hover:underline">← {t('back')}</Link>
      {archive.boards.length === 0 ? <p className="rounded-2xl border bg-card p-5">{t('empty')}</p>
        : <ul className="grid gap-3">{archive.boards.map((board) => <li key={board.id}>
          <Link href={{ pathname: '/tutoring/lessons/[lessonId]/board', params: { lessonId: board.id } }} prefetch={false}
            className="block rounded-2xl border bg-card p-5 hover:border-primary">
            <span className="block break-words font-medium">{board.title}</span>
            <time className="text-sm text-muted-foreground" dateTime={board.startsAt}>
              {format.dateTime(new Date(board.startsAt), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Almaty' })}
            </time>
          </Link>
        </li>)}</ul>}
    </div>
  </>;
}
