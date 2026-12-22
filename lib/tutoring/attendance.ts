import { z } from 'zod';

export const attendanceStatus = z.enum(['unmarked', 'present', 'absent']);
export type AttendanceStatus = z.infer<typeof attendanceStatus>;
const time = z.iso.datetime({ offset: true });
const revision = z.number().int().nonnegative();
export const attendanceCounts = z.object({
  present: z.number().int().nonnegative(),
  absent: z.number().int().nonnegative(),
  unmarked: z.number().int().nonnegative(),
});
const mark = z.object({ id: z.uuid(), status: attendanceStatus }).strict();
export const attendanceSaveInput = z.object({
  lessonId: z.uuid(), revision,
  marks: z.array(mark).min(1).max(20).refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length),
}).strict();
export const attendanceSaveResult = z.discriminatedUnion('status', [
  z.object({ status: z.literal('saved'), revision }),
  z.object({ status: z.enum(['denied', 'invalid', 'conflict', 'unavailable']) }),
]);
export type AttendanceSaveResult = z.infer<typeof attendanceSaveResult>;
export const lessonAttendance = z.object({
  title: z.string(), groupId: z.uuid(), startsAt: time, revision,
  students: z.array(mark.extend({ name: z.string().nullable() })),
});
export type AttendanceStudent = z.infer<typeof lessonAttendance>['students'][number];
export const groupAttendance = z.object({
  name: z.string(), managed: z.boolean(), lessons: z.array(z.object({
    id: z.uuid(), title: z.string(), startsAt: time, totals: attendanceCounts.nullable(), ownStatus: attendanceStatus.nullable(),
  })),
});
