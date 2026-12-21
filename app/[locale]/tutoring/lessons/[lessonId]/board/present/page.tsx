import { getTranslations, setRequestLocale } from 'next-intl/server';
import { z } from 'zod';
import { BoardPresentation } from '@/components/tutoring/board/BoardPresentation';
import { blankBoard } from '@/lib/tutoring/board';
import { readAuthorizedLessonBoard } from '@/lib/tutoring/read-board';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'tutoring.board' });
  return { title: t('editor') };
}

export default async function LessonPresentationPage({ params, searchParams }: {
  params: Promise<{ locale: string; lessonId: string }>;
  searchParams: Promise<{ session?: string | string[] }>;
}) {
  const { locale, lessonId } = await params;
  setRequestLocale(locale);
  const [board, query] = await Promise.all([readAuthorizedLessonBoard(locale, lessonId), searchParams]);
  const session = z.uuid().safeParse(query.session);
  return <BoardPresentation lessonId={lessonId} session={session.success ? session.data : undefined}
    drawing={board.drawing ?? blankBoard} />;
}
