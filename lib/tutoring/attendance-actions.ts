'use server';

import { revalidatePath } from 'next/cache';
import { getRequestAuth } from '@/lib/supabase/request-auth';
import { isTemporaryAuthError } from '@/lib/supabase/auth-errors';
import { isTutorPilotEnabled } from './access';
import { attendanceSaveInput, attendanceSaveResult, type AttendanceSaveResult } from './attendance';

export async function saveTutorAttendance(raw: unknown): Promise<AttendanceSaveResult> {
  if (!isTutorPilotEnabled()) return { status: 'denied' };
  const input = attendanceSaveInput.safeParse(raw);
  if (!input.success) return { status: 'invalid' };
  try {
    const { client, user, error: authError } = await getRequestAuth();
    if (isTemporaryAuthError(authError)) return { status: 'unavailable' };
    if (!user) return { status: 'denied' };
    const { data, error } = await client.rpc('tutor_save_attendance_v1', {
      target_lesson: input.data.lessonId, expected_revision: input.data.revision, marks: input.data.marks,
    });
    const result = attendanceSaveResult.safeParse(data);
    if (error || !result.success) return { status: 'unavailable' };
    if (result.data.status === 'saved') {
      revalidatePath('/[locale]/tutoring/groups/[groupId]/attendance', 'page');
      revalidatePath('/[locale]/tutoring/lessons/[lessonId]/attendance', 'page');
    }
    return result.data;
  } catch {
    return { status: 'unavailable' };
  }
}
