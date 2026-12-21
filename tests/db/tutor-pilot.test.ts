import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { createDbHarness } from './helpers';

test('paid groups isolate lessons, enforce seat limits and replay payment confirmation safely', async () => {
  const db = await createDbHarness();
  try {
    const [operator, tutor, otherTutor, student, outsider] = await Promise.all(
      ['operator', 'teacher', 'other-teacher', 'student', 'outsider'].map((role) => db.actor(`tutor-${role}`)),
    );
    await db.execute("INSERT INTO public.tutor_staff(user_id, role) VALUES ($1,'operator'),($2,'tutor'),($3,'tutor')",
      [operator.id, tutor.id, otherTutor.id]);
    const create = { group_name: 'Synthetic tutoring', group_locale: 'kk', group_seats: 1 };
    expect((await db.rpc(student, 'tutor_create_group_v1', create)).status).toBe(403);
    const group = await db.rpc(tutor, 'tutor_create_group_v1', create);
    const otherGroup = await db.rpc(otherTutor, 'tutor_create_group_v1', { ...create, group_locale: 'ru' });
    expect(group.status).toBe(200);
    expect(otherGroup.status).toBe(200);
    const payment = { target_group: group.data, student_email: student.email.toUpperCase(), reference: randomUUID(), days: 30 };
    expect((await db.rpc(tutor, 'tutor_record_payment_v1', payment)).status).toBe(403);
    const [paid, retried] = await Promise.all([
      db.rpc(operator, 'tutor_record_payment_v1', payment), db.rpc(operator, 'tutor_record_payment_v1', payment),
    ]);
    expect(paid.status).toBe(200);
    expect(retried).toEqual(paid);
    expect((await db.rpc(operator, 'tutor_record_payment_v1', { ...payment, days: 7 })).status).toBe(409);
    expect((await db.rpc(operator, 'tutor_record_payment_v1', {
      ...payment, student_email: outsider.email, reference: randomUUID(),
    })).data).toMatchObject({ code: 'P0001' });
    expect((await db.rpc(operator, 'tutor_record_payment_v1', {
      ...payment, target_group: otherGroup.data, reference: randomUUID(),
    })).status).toBe(200);

    const meeting = {
      target_group: group.data,
      lesson_title: 'Synthetic lesson',
      lesson_start: new Date(Date.now() + 4 * 60_000).toISOString(),
      duration_minutes: 50,
      lesson_meet_url: 'https://meet.google.com/abc-defg-hij',
    };
    expect((await db.rpc(otherTutor, 'tutor_schedule_lesson_v1', meeting)).status).toBe(403);
    expect((await db.rpc(tutor, 'tutor_schedule_lesson_v1', {
      ...meeting, lesson_meet_url: 'https://meet.google.com.example.test/abc-defg-hij',
    })).status).toBeGreaterThanOrEqual(400);
    const lesson = await db.rpc(tutor, 'tutor_schedule_lesson_v1', meeting);
    expect(lesson.status).toBe(200);
    const lookup = { target_lesson: lesson.data };
    expect((await db.rpc(student, 'tutor_meet_link_v1', lookup)).data).toBe(meeting.lesson_meet_url);
    for (const actor of [operator, otherTutor, outsider]) {
      expect((await db.rpc(actor, 'tutor_meet_link_v1', lookup)).data).toBeNull();
    }
    expect((await db.rpc('anon', 'tutor_meet_link_v1', lookup)).status).toBeGreaterThanOrEqual(400);
    expect([403, 404]).toContain((await db.rest(outsider, '/rest/v1/tutor_lessons?select=meet_url')).status);

    const dashboard = await db.rpc(student, 'tutor_dashboard_v1', {});
    expect(dashboard.data).toMatchObject({ canTutor: false, canOperate: false, groups: expect.arrayContaining([
      expect.objectContaining({ id: group.data, locale: 'kk' }),
      expect.objectContaining({ id: otherGroup.data, locale: 'ru' }),
    ]) });
    expect(JSON.stringify(dashboard.data)).not.toContain('meet.google.com');

    await db.execute("UPDATE public.tutor_access_grants SET starts_at = now() - interval '2 days', ends_at = now() - interval '1 day' WHERE id = $1",
      [paid.data]);
    expect((await db.rpc(student, 'tutor_meet_link_v1', lookup)).data).toBeNull();
    const fresh = { ...payment, reference: randomUUID() };
    expect((await db.rpc(operator, 'tutor_record_payment_v1', fresh)).status).toBe(200);
    expect((await db.rpc(operator, 'tutor_revoke_payment_v1', { reference: fresh.reference })).status).toBe(204);
    expect((await db.rpc(student, 'tutor_meet_link_v1', lookup)).data).toBeNull();
    expect((await db.rpc(tutor, 'tutor_cancel_lesson_v1', lookup)).status).toBe(204);
    expect((await db.rpc(tutor, 'tutor_meet_link_v1', lookup)).data).toBeNull();
    expect((await db.rpc(student, 'tutor_dashboard_v1', {})).data).toMatchObject({
      groups: [expect.objectContaining({ id: otherGroup.data })],
    });
  } finally {
    await db.close();
  }
});
