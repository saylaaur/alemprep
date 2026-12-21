'use server';

import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { getRequestAuth } from '@/lib/supabase/request-auth';
import { isTemporaryAuthError } from '@/lib/supabase/auth-errors';
import { isTutorPilotEnabled } from './access';
import { boardDrawing, boardRevision, savedBoard, type SaveBoardResult } from './board';

const change = z.object({ lessonId: z.uuid(), revision: boardRevision, drawing: boardDrawing }).strict();

export async function saveLessonBoard(raw: unknown): Promise<SaveBoardResult> {
  if (!isTutorPilotEnabled()) return { status: 'denied' };
  try {
    const { user, error: authError } = await getRequestAuth();
    if (isTemporaryAuthError(authError)) return { status: 'unavailable' };
    if (!user) return { status: 'denied' };
    const parsed = change.safeParse(raw);
    if (!parsed.success) return { status: 'invalid' };
    const { lessonId, revision, drawing } = parsed.data;
    const { data, error } = await createAdminClient().rpc('tutor_save_lesson_board_v1', {
      actor: user.id, target_lesson: lessonId, expected_revision: revision, next_drawing: drawing,
    });
    if (error) return { status: 'unavailable' };
    const result = savedBoard.safeParse(data);
    return result.success ? result.data : { status: 'unavailable' };
  } catch {
    return { status: 'unavailable' };
  }
}
