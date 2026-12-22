import { z } from 'zod';
import { attendanceCounts } from './attendance';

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

const work = z.object({ id: z.uuid(), title: z.string(), dueAt: time });
const report = z.object({ name: z.string(), measuredAt: time, totals });

export const tutorProgress = z.discriminatedUnion('managed', [
  report.extend({
    managed: z.literal(false),
    history: z.array(work.extend({
      status: z.enum(['submitted', 'overdue', 'pending']),
      points: count.nullable(),
      possible: count.nullable(),
    })),
  }),
  report.extend({
    managed: z.literal(true),
    workOptions: z.array(work),
    selectedWorkId: z.uuid().nullable(),
    students: z.array(totals.extend({
      id: z.uuid(),
      name: z.string().nullable(),
      active: z.boolean(),
      attendance: attendanceCounts,
      selectedResult: z.object({
        status: z.enum(['submitted', 'overdue', 'pending', 'notAssigned']),
        points: count.nullable(),
        possible: count.nullable(),
      }).nullable(),
    })),
  }),
]);

export const progressPeriods = [7, 30, 90] as const;
