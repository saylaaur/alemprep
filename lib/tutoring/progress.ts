import { z } from 'zod';

const count = z.number().int().nonnegative();
const time = z.iso.datetime({ offset: true });
const totals = z.object({
  assigned: count,
  submitted: count,
  pending: count,
  overdue: count,
  points: count,
  possible: count,
});

export const tutorProgress = z.object({
  name: z.string(),
  managed: z.boolean(),
  measuredAt: time,
  totals,
  students: z.array(totals.extend({
    id: z.uuid(),
    name: z.string().nullable(),
    active: z.boolean(),
  })),
  history: z.array(z.object({
    id: z.uuid(),
    title: z.string(),
    dueAt: time,
    status: z.enum(['submitted', 'overdue', 'pending']),
    points: count.nullable(),
    possible: count.nullable(),
  })),
});

export const progressPeriods = [7, 30, 90] as const;
