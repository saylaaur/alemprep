'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { toPublicQuestion } from '@/lib/content/public-question';
import { gradeVersionAnswer } from '@/lib/learning/grading';
import { hasCompleteAnswer } from '@/lib/learning/pending';
import { validateHomeworkAnswers } from '@/lib/learning/validation';
import { createAdminClient } from '@/lib/supabase/admin';
import { isTemporaryAuthError } from '@/lib/supabase/auth-errors';
import { getRequestAuth } from '@/lib/supabase/request-auth';
import { isTutorPilotEnabled } from './access';
import type { TutorFormResult } from './contracts';
import { homeworkPublish, homeworkReceipt, type HomeworkSubmission } from './homework-contracts';
import { readIssuedHomework } from './homework-repository';

export async function publishTutorHomework(_previous: TutorFormResult | null, form: FormData): Promise<TutorFormResult> {
  if (!isTutorPilotEnabled()) return 'denied';
  const parsed = homeworkPublish.safeParse(Object.fromEntries(form));
  if (!parsed.success) return 'invalid';
  const { client, user, error: authError } = await getRequestAuth();
  if (isTemporaryAuthError(authError)) return 'unavailable';
  if (!user) return 'denied';
  const { error } = await client.rpc('tutor_publish_homework_v1', parsed.data);
  if (error) {
    switch (error.code) {
      case '42501': return 'denied';
      case 'P0001': return 'noStudents';
      case 'P0002': return 'noQuestions';
      case '23505': return 'conflict';
      case '23503':
      case '23514': return 'invalid';
      default: return 'unavailable';
    }
  }
  revalidatePath('/[locale]/tutoring/groups/[groupId]/homework', 'page');
  revalidatePath('/[locale]/tutoring/groups/[groupId]/progress', 'page');
  return 'saved';
}

export async function submitTutorHomework(workId: string, raw: unknown): Promise<HomeworkSubmission> {
  if (!isTutorPilotEnabled()) return { error: 'denied' };
  if (!z.uuid().safeParse(workId).success) return { error: 'invalid' };
  let answers;
  try {
    answers = validateHomeworkAnswers(raw);
  } catch {
    return { error: 'invalid' };
  }
  try {
    const { user, error: authError } = await getRequestAuth();
    if (isTemporaryAuthError(authError)) return { error: 'unavailable' };
    if (!user) return { error: 'denied' };
    const issued = await readIssuedHomework(user.id, workId);
    if ('error' in issued) return issued;
    if (issued.detail.managed) return { error: 'denied' };
    if (issued.detail.receipt) return { receipt: issued.detail.receipt };
    if (issued.versions.length !== issued.detail.questionCount) return { error: 'noQuestions' };
    if (Object.keys(answers).length !== issued.detail.questionCount) return { error: 'invalid' };

    let earned = 0;
    let possible = 0;
    for (const version of issued.versions) {
      const answer = answers[version.id] ?? null;
      if (!hasCompleteAnswer(toPublicQuestion(version), answer)) return { error: 'invalid' };
      const grade = gradeVersionAnswer(version, answer);
      earned += grade.points;
      possible += grade.maxPoints;
    }
    const { data, error } = await createAdminClient().rpc('tutor_commit_homework_v1', {
      actor: user.id, work_id: workId, submitted_answers: answers, earned, possible,
    });
    if (error?.code === '22023') return { error: 'expired' };
    if (error?.code === '42501') return { error: 'denied' };
    if (error?.code === 'P0002') return { error: 'noQuestions' };
    const parsed = homeworkReceipt.safeParse(data);
    if (error || !parsed.success) return { error: 'unavailable' };
    revalidatePath('/[locale]/tutoring/groups/[groupId]/homework', 'page');
    revalidatePath('/[locale]/tutoring/groups/[groupId]/progress', 'page');
    revalidatePath('/[locale]/tutoring/homework/[workId]', 'page');
    return { receipt: parsed.data };
  } catch {
    return { error: 'unavailable' };
  }
}
