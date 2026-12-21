'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getRequestAuth } from '@/lib/supabase/request-auth';
import { isTemporaryAuthError } from '@/lib/supabase/auth-errors';
import { isTutorPilotEnabled } from './access';
import { almatyLessonTime, meetUrl, paymentReference, tutorLocale, type TutorFormResult } from './contracts';

type TutorClient = Awaited<ReturnType<typeof getRequestAuth>>['client'];

async function save<T>(
  schema: z.ZodType<T>,
  form: FormData,
  write: (client: TutorClient, values: T) => PromiseLike<{ error: { code: string } | null }>,
): Promise<TutorFormResult> {
  if (!isTutorPilotEnabled()) return 'denied';
  const parsed = schema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return 'invalid';
  try {
    const { client, user, error: authError } = await getRequestAuth();
    if (isTemporaryAuthError(authError)) return 'unavailable';
    if (!user) return 'denied';
    const { error } = await write(client, parsed.data);
    if (error) {
      switch (error.code) {
        case '42501': return 'denied';
        case 'P0002': return 'missing';
        case 'P0001': return 'full';
        case '23505': return 'conflict';
        case '22023':
        case '23514': return 'invalid';
        default: return 'unavailable';
      }
    }
    revalidatePath('/[locale]/tutoring', 'page');
    return 'saved';
  } catch {
    return 'unavailable';
  }
}

const group = z.object({
  group_name: z.string().trim().min(2).max(80),
  group_locale: tutorLocale,
  group_seats: z.coerce.number().int().min(1).max(20),
});

export async function createTutorGroup(_previous: TutorFormResult | null, form: FormData) {
  return save(group, form, (client, values) => client.rpc('tutor_create_group_v1', values));
}

const payment = z.object({
  target_group: z.uuid(),
  student_email: z.email().max(254),
  reference: paymentReference,
  days: z.coerce.number().int().min(1).max(90),
});

export async function recordTutorPayment(_previous: TutorFormResult | null, form: FormData) {
  return save(payment, form, (client, values) => client.rpc('tutor_record_payment_v1', values));
}

export async function revokeTutorPayment(_previous: TutorFormResult | null, form: FormData) {
  return save(z.object({ reference: paymentReference }), form,
    (client, values) => client.rpc('tutor_revoke_payment_v1', values));
}

const lesson = z.object({
  target_group: z.uuid(),
  lesson_title: z.string().trim().min(2).max(100),
  lesson_start: almatyLessonTime,
  duration_minutes: z.coerce.number().int().min(15).max(60),
  lesson_meet_url: meetUrl,
});

export async function scheduleTutorLesson(_previous: TutorFormResult | null, form: FormData) {
  return save(lesson, form, (client, values) => client.rpc('tutor_schedule_lesson_v1', values));
}

export async function cancelTutorLesson(_previous: TutorFormResult | null, form: FormData) {
  return save(z.object({ target_lesson: z.uuid() }), form,
    (client, values) => client.rpc('tutor_cancel_lesson_v1', values));
}
