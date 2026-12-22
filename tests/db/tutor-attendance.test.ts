import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { createDbHarness } from './helpers';
import { seedTutorBoardLesson } from '../fixtures/tutor-board';

test('attendance snapshots the eligible pupils and rejects stale and foreign edits', async () => {
  const db = await createDbHarness();
  try {
    const { tutor, pupil, otherTutor, operator, groupId, lessonId, lessonTitle } = await seedTutorBoardLesson(db);
    const lesson = { target_lesson: lessonId };
    const group = { target_group: groupId };
    const present = { ...lesson, expected_revision: 0, marks: [{ id: pupil.id, status: 'present' }] };
    expect((await db.rpc(tutor, 'tutor_attendance_lesson_v1', lesson)).data).toBeNull();
    expect((await db.rpc(tutor, 'tutor_save_attendance_v1', present)).data).toEqual({ status: 'denied' });

    await db.execute("UPDATE public.tutor_access_grants SET starts_at = now() - interval '1 day' WHERE group_id = $1", [groupId]);
    await db.execute("UPDATE public.tutor_lessons SET starts_at = now() - interval '30 minutes', ends_at = now() + interval '20 minutes' WHERE id = $1", [lessonId]);
    const late = await db.actor('attendance-late');
    expect((await db.rpc(operator, 'tutor_record_payment_v1', {
      target_group: groupId, student_email: late.email, reference: randomUUID(), days: 30,
    })).status).toBe(200);
    expect((await db.rpc(tutor, 'tutor_attendance_lesson_v1', lesson)).data).toMatchObject({
      title: lessonTitle, revision: 0, students: [{ id: pupil.id, status: 'unmarked' }],
    });
    expect((await db.rpc(otherTutor, 'tutor_attendance_lesson_v1', lesson)).data).toBeNull();
    expect((await db.rpc(pupil, 'tutor_attendance_lesson_v1', lesson)).data).toBeNull();
    expect((await db.rpc(otherTutor, 'tutor_save_attendance_v1', present)).data).toEqual({ status: 'denied' });
    expect((await db.rpc(pupil, 'tutor_save_attendance_v1', present)).data).toEqual({ status: 'denied' });
    expect((await db.rpc(tutor, 'tutor_save_attendance_v1', { ...present, marks: [{ id: late.id, status: 'present' }] })).data)
      .toEqual({ status: 'conflict' });
    expect((await db.rpc(tutor, 'tutor_save_attendance_v1', { ...present, marks: [...present.marks, ...present.marks] })).data)
      .toEqual({ status: 'invalid' });

    const saved = await db.rpc(tutor, 'tutor_save_attendance_v1', present);
    expect(saved.data).toEqual({ status: 'saved', revision: 1 });
    expect(await db.rpc(tutor, 'tutor_save_attendance_v1', present)).toEqual(saved);
    const absent = { ...present, marks: [{ id: pupil.id, status: 'absent' }] };
    expect((await db.rpc(tutor, 'tutor_save_attendance_v1', absent)).data).toEqual({ status: 'conflict' });
    expect((await db.rpc(tutor, 'tutor_save_attendance_v1', { ...absent, expected_revision: 1 })).data)
      .toEqual({ status: 'saved', revision: 2 });
    expect((await db.rpc(tutor, 'tutor_attendance_group_v1', group)).data).toMatchObject({
      managed: true, lessons: [{ id: lessonId, ownStatus: null, totals: { present: 0, absent: 1, unmarked: 0 } }],
    });
    expect((await db.rpc(pupil, 'tutor_attendance_group_v1', group)).data).toMatchObject({
      managed: false, lessons: [{ id: lessonId, ownStatus: 'absent', totals: null }],
    });
    expect((await db.rpc(late, 'tutor_attendance_group_v1', group)).data).toMatchObject({ lessons: [] });
    expect((await db.rpc(operator, 'tutor_attendance_group_v1', group)).data).toBeNull();
    await db.execute("UPDATE public.tutor_access_grants SET revoked_at=now() WHERE group_id=$1 AND student_id=$2", [groupId, pupil.id]);
    expect((await db.rpc(pupil, 'tutor_attendance_group_v1', group)).data).toBeNull();
    expect((await db.rpc(tutor, 'tutor_attendance_lesson_v1', lesson)).data).toMatchObject({
      revision: 2, students: [{ id: pupil.id, status: 'absent' }],
    });
    const progress = { ...group, period_days: 7, target_homework: null };
    expect((await db.rpc(otherTutor, 'tutor_group_progress_v1', progress)).data).toBeNull();
    expect((await db.rpc(tutor, 'tutor_group_progress_v1', progress)).data).toMatchObject({
      students: expect.arrayContaining([
        expect.objectContaining({ id: pupil.id, active: false, assigned: 0, attendance: { present: 0, absent: 1, unmarked: 0 } }),
        expect.objectContaining({ id: late.id, active: true, assigned: 0, attendance: { present: 0, absent: 0, unmarked: 0 } }),
      ]),
    });
  } finally {
    await db.close();
  }
});
