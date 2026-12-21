import { z } from 'zod';
import { almatyLessonTime, tutorLocale } from './contracts';

const date = z.iso.datetime({ offset: true });
const count = z.number().int().nonnegative();
export const homeworkReceipt = z.object({
  points: count,
  maxPoints: count,
  submittedAt: date,
});
export type HomeworkReceipt = z.infer<typeof homeworkReceipt>;

export const homeworkGroup = z.object({
  name: z.string(), locale: tutorLocale, managed: z.boolean(),
  topics: z.array(z.object({ id: z.uuid(), name: z.string(), questions: count })),
  works: z.array(z.object({
    id: z.uuid(), title: z.string(), dueAt: date, questionCount: count,
    recipientCount: count, submittedCount: count, submitted: z.boolean(),
  })),
});

export const homeworkPublish = z.object({
  work_id: z.uuid(),
  target_group: z.uuid(),
  topic: z.uuid(),
  work_title: z.string().trim().min(2).max(100),
  question_limit: z.coerce.number().int().min(1).max(10),
  work_due_at: almatyLessonTime,
});

export const homeworkDetail = z.object({
  id: z.uuid(), groupId: z.uuid(), title: z.string(), locale: tutorLocale, managed: z.boolean(),
  questionCount: count, dueAt: date,
  items: z.array(z.unknown()),
  receipt: homeworkReceipt.nullable(),
  report: z.array(z.object({
    id: z.uuid(), name: z.string().nullable(), points: count.nullable(), maxPoints: count.nullable(), submittedAt: date.nullable(),
  })),
});
export type HomeworkDetail = Omit<z.infer<typeof homeworkDetail>, 'items'>;

export type HomeworkSubmission = { receipt: HomeworkReceipt } | {
  error: 'invalid' | 'denied' | 'expired' | 'noQuestions' | 'unavailable';
};
