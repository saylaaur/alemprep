import { randomUUID } from 'node:crypto';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { z } from 'zod';
import { BoardEditor } from '@/components/tutoring/board/BoardEditor';
import { blankBoard } from '@/lib/tutoring/board';
import { readAuthorizedLessonBoard } from '@/lib/tutoring/read-board';

export const dynamic = 'force-dynamic';

export default async function LessonBoardPage({ params, searchParams }: {
  params: Promise<{ locale: string; lessonId: string }>;
  searchParams: Promise<{ session?: string | string[] }>;
}) {
  const { locale, lessonId } = await params;
  setRequestLocale(locale);
  const [board, t, query] = await Promise.all([
    readAuthorizedLessonBoard(locale, lessonId), getTranslations('tutoring.board'), searchParams,
  ]);
  const resume = z.uuid().safeParse(query.session);
  const session = resume.success ? resume.data : randomUUID();
  return <main className="mx-auto grid min-h-dvh max-w-6xl content-start gap-4 px-4 py-5 sm:px-6">
    <a href={`/${locale}/tutoring`} className="w-fit text-sm font-medium text-primary hover:underline">← {t('back')}</a>
    <header>
      <p className="text-sm text-muted-foreground">{t('editor')}</p>
      <h1 className="break-words text-2xl font-semibold tracking-tight sm:text-3xl">{board.title}</h1>
    </header>
    <BoardEditor key={lessonId} lessonId={lessonId} session={session} drawing={board.drawing ?? blankBoard} revision={board.revision}
      shareHref={`/${locale}/tutoring/lessons/${lessonId}/board/present?session=${session}`} />
  </main>;
}
