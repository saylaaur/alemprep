import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { seedTutorBoardLesson } from '../fixtures/tutor-board';
import { seedTutorHomeworkTopic } from '../fixtures/tutor-homework';
import { createDbHarness } from './helpers';

test('notices follow the roster, join window, deadline, submission and current access', async () => {
  const db = await createDbHarness();
  try {
    const { tutor, otherTutor, operator, pupil, groupId, lessonId } = await seedTutorBoardLesson(db);
    const topic = await seedTutorHomeworkTopic(db);
    const workId = randomUUID();
    const published = await db.rpc(tutor, 'tutor_publish_homework_v1', {
      work_id: workId, target_group: groupId, topic, work_title: 'Synthetic notices homework',
      question_limit: 1, work_due_at: new Date(Date.now() + 60 * 60_000).toISOString(),
    });
    expect(published.status).toBe(200);

    const late = await db.actor('notices-late');
    expect((await db.rpc(operator, 'tutor_record_payment_v1', {
      target_group: groupId, student_email: late.email, reference: randomUUID(), days: 30,
    })).status).toBe(200);

    const list = 'tutor_notifications_v1';
    const dismiss = 'tutor_dismiss_notification_v1';
    const newNotice = { target_id: workId, target_kind: 'newHomework' };
    expect([401, 403, 404]).toContain((await db.rpc('anon', list, {})).status);
    expect([401, 403, 404]).toContain((await db.rpc('anon', dismiss, newNotice)).status);
    expect((await db.rpc(otherTutor, list, {})).data).toEqual([]);
    expect((await db.rpc(tutor, list, {})).data).toEqual([]);
    expect((await db.rpc(late, list, {})).data).toMatchObject([{ id: lessonId, kind: 'lesson' }]);
    await db.rpc(late, dismiss, newNotice);
    expect(await db.scalar('SELECT count(*)::int FROM tutor_private.notification_reads WHERE student_id = $1', [late.id])).toBe(0);

    expect((await db.rpc(pupil, list, {})).data).toMatchObject([
      { id: lessonId, kind: 'lesson' }, { id: workId, kind: 'newHomework' },
    ]);
    expect((await db.rpc(pupil, dismiss, newNotice)).status).toBe(204);
    expect((await db.rpc(pupil, dismiss, newNotice)).status).toBe(204);
    expect(await db.scalar('SELECT count(*)::int FROM tutor_private.notification_reads WHERE student_id = $1', [pupil.id])).toBe(1);
    expect((await db.rpc(pupil, list, {})).data).toMatchObject([{ id: lessonId, kind: 'lesson' }]);

    await db.execute("UPDATE public.tutor_lessons SET starts_at = now() + interval '11 minutes', ends_at = now() + interval '55 minutes' WHERE id = $1", [lessonId]);
    await db.execute("UPDATE public.tutor_homework SET created_at = now() - interval '1 hour' WHERE id = $1", [workId]);
    expect((await db.rpc(pupil, list, {})).data).toMatchObject([{ id: workId, kind: 'deadline' }]);

    const args = { actor: pupil.id, work_id: workId };
    const { items } = (await db.rpc('service', 'tutor_homework_detail_v1', args)).data as { items: [{ id: string }] };
    expect((await db.rpc('service', 'tutor_commit_homework_v1', {
      ...args, submitted_answers: { [items[0].id]: 'A' }, earned: 1, possible: 1,
    })).status).toBe(200);
    expect((await db.rpc(pupil, list, {})).data).toEqual([]);

    await db.execute("UPDATE public.tutor_lessons SET starts_at = now() + interval '8 minutes', ends_at = now() + interval '55 minutes' WHERE id = $1", [lessonId]);
    await db.execute("UPDATE public.tutor_access_grants SET ends_at = now() + interval '1 minute' WHERE student_id = $1", [late.id]);
    expect((await db.rpc(late, list, {})).data).toEqual([]);
    expect((await db.rpc(pupil, list, {})).data).toMatchObject([{ id: lessonId, kind: 'lesson' }]);
    await db.execute('UPDATE public.tutor_access_grants SET revoked_at = now() WHERE student_id = $1', [pupil.id]);
    expect((await db.rpc(pupil, list, {})).data).toEqual([]);
  } finally {
    await db.close();
  }
});
