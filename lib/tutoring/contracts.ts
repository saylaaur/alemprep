import { z } from 'zod';

export const meetUrl = z.string().regex(/^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/);
export const paymentReference = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{2,79}$/);
export const tutorLocale = z.enum(['ru', 'kk']);
const groupSummary = z.object({ id: z.uuid(), name: z.string(), locale: tutorLocale });

export const tutorDashboard = z.object({
  canTutor: z.boolean(),
  canOperate: z.boolean(),
  operatorGroups: z.array(groupSummary),
  groups: z.array(groupSummary.extend({
    managed: z.boolean(),
    accessUntil: z.iso.datetime({ offset: true }).nullable(),
    seats: z.number().int(),
    occupied: z.number().int().nullable(),
    lessons: z.array(z.object({
      id: z.uuid(),
      title: z.string(),
      startsAt: z.iso.datetime({ offset: true }),
      endsAt: z.iso.datetime({ offset: true }),
      canJoin: z.boolean(),
    })),
  })),
});

export type TutorDashboard = z.infer<typeof tutorDashboard>;
export type TutorFormResult = 'saved' | 'invalid' | 'denied' | 'missing' | 'conflict' | 'full' | 'unavailable'
  | 'noStudents' | 'noQuestions';

export const almatyLessonTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/).transform((value, ctx) => {
  // The form always displays Almaty time, independent of the browser zone.
  const date = new Date(value + ':00+05:00');
  if (!Number.isFinite(date.getTime()) || new Date(date.getTime() + 5 * 3600_000).toISOString().slice(0, 16) !== value) {
    ctx.addIssue({ code: 'custom', message: 'Invalid lesson date' });
    return z.NEVER;
  }
  return date.toISOString();
});
