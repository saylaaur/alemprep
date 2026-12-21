import 'server-only';

import { notFound } from 'next/navigation';
import { z } from 'zod';
import { isTemporaryAuthError } from '@/lib/supabase/auth-errors';
import { getRequestAuth } from '@/lib/supabase/request-auth';
import { isTutorPilotEnabled } from './access';
import { lessonBoard } from './board';
import { tutorLocale } from './contracts';

export async function readAuthorizedLessonBoard(locale: string, lessonId: string) {
  if (!isTutorPilotEnabled() || !tutorLocale.safeParse(locale).success || !z.uuid().safeParse(lessonId).success) notFound();
  const { client, user, error: authError } = await getRequestAuth();
  if (isTemporaryAuthError(authError)) throw new Error('Authentication is temporarily unavailable');
  if (!user) notFound();
  const { data, error } = await client.rpc('tutor_lesson_board_v1', { target_lesson: lessonId });
  if (error) throw new Error('Lesson board is temporarily unavailable');
  if (data === null) notFound();
  return lessonBoard.parse(data);
}
