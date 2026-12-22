import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { createDbHarness } from './helpers';
import { seedTutorHomeworkTopic } from '../fixtures/tutor-homework';

test('homework snapshots its locale and roster, protects private items, and keeps the first saved receipt', async () => {
  const db = await createDbHarness();
  try {
    const [tutor, operator, learner, late] = await Promise.all(
      ['tutor', 'operator', 'learner', 'late'].map((name) => db.actor(`homework-${name}`)),
    );
    await db.execute("INSERT INTO public.tutor_staff(user_id, role) VALUES ($1,'tutor'),($2,'operator')", [tutor.id, operator.id]);
    const group = await db.rpc(tutor, 'tutor_create_group_v1', { group_name: 'Synthetic homework', group_locale: 'kk', group_seats: 5 });
    expect(group.status).toBe(200);
    const grant = { target_group: group.data, student_email: learner.email, reference: randomUUID(), days: 30 };
    expect((await db.rpc(operator, 'tutor_record_payment_v1', grant)).status).toBe(200);
    const topic = await seedTutorHomeworkTopic(db);
    const work = { work_id: randomUUID(), target_group: group.data, topic, work_title: 'Алгебра', question_limit: 1,
      work_due_at: new Date(Date.now() + 60 * 60_000).toISOString() };
    expect((await db.rpc(learner, 'tutor_publish_homework_v1', work)).status).toBe(403);
    const first = await db.rpc(tutor, 'tutor_publish_homework_v1', work);
    expect(first.status).toBe(200);
    expect(await db.rpc(tutor, 'tutor_publish_homework_v1', work)).toEqual(first);
    expect((await db.rpc(operator, 'tutor_record_payment_v1', { ...grant, student_email: late.email, reference: randomUUID() })).status).toBe(200);
    expect((await db.rpc(late, 'tutor_homework_group_v1', { target_group: group.data })).data).toMatchObject({ works: [] });

    const args = { actor: learner.id, work_id: work.work_id };
    expect([403, 404]).toContain((await db.rpc(learner, 'tutor_homework_detail_v1', args)).status);
    expect((await db.rpc('service', 'tutor_homework_detail_v1', { ...args, actor: late.id })).data).toBeNull();
    const issued = await db.rpc('service', 'tutor_homework_detail_v1', args);
    expect(issued.data).toMatchObject({ locale: 'kk', items: [expect.objectContaining({ locale: 'kk' })], report: [], receipt: null });
    const { items } = issued.data as { items: [{ id: string }] };
    const submission = { ...args, submitted_answers: { [items[0].id]: 'A' }, earned: 1, possible: 1 };
    expect([403, 404]).toContain((await db.rpc(learner, 'tutor_commit_homework_v1', submission)).status);
    const committed = await db.rpc('service', 'tutor_commit_homework_v1', submission);
    expect(committed.data).toMatchObject({ points: 1, maxPoints: 1 });
    expect(await db.rpc('service', 'tutor_commit_homework_v1', { ...submission, earned: 0 })).toEqual(committed);
    expect((await db.rpc('service', 'tutor_homework_detail_v1', { ...args, actor: tutor.id })).data).toMatchObject({
      items: [], report: [{ id: learner.id, points: 1, maxPoints: 1 }],
    });
    const progressArgs = { target_group: group.data, period_days: 30 };
    expect((await db.rpc(operator, 'tutor_homework_progress_v1', progressArgs)).data).toBeNull();
    expect((await db.rpc(learner, 'tutor_homework_progress_v1', progressArgs)).data).toMatchObject({
      managed: false, totals: { assigned: 1, submitted: 1, pending: 0, overdue: 0, points: 1, possible: 1 },
      students: [], history: [{ id: work.work_id, status: 'submitted' }],
    });
    expect((await db.rpc(late, 'tutor_homework_progress_v1', progressArgs)).data).toMatchObject({
      managed: false, totals: { assigned: 0, submitted: 0, points: 0, possible: 0 }, students: [], history: [],
    });
    await db.execute("UPDATE public.tutor_access_grants SET revoked_at = now() WHERE payment_reference = $1", [grant.reference]);
    expect((await db.rpc('service', 'tutor_homework_detail_v1', args)).data).toBeNull();
    expect((await db.rpc(learner, 'tutor_homework_progress_v1', progressArgs)).data).toBeNull();
    expect((await db.rpc(tutor, 'tutor_homework_progress_v1', progressArgs)).data).toMatchObject({
      managed: true, history: [],
      students: expect.arrayContaining([
        expect.objectContaining({ id: learner.id, active: false, assigned: 1, submitted: 1 }),
        expect.objectContaining({ id: late.id, active: true, assigned: 0, submitted: 0 }),
      ]),
    });
    const selected = { ...progressArgs, target_homework: work.work_id };
    expect([401, 403, 404]).toContain((await db.rpc('anon', 'tutor_group_progress_v1', selected)).status);
    expect((await db.rpc(operator, 'tutor_group_progress_v1', selected)).data).toBeNull();
    expect((await db.rpc(learner, 'tutor_group_progress_v1', selected)).data).toBeNull();
    const personal = (await db.rpc(late, 'tutor_group_progress_v1', selected)).data;
    expect(personal).toMatchObject({ managed: false, students: [], history: [] });
    expect(personal).not.toHaveProperty('workOptions');
    expect((await db.rpc(tutor, 'tutor_group_progress_v1', selected)).data).toMatchObject({
      selectedWorkId: work.work_id,
      students: expect.arrayContaining([
        expect.objectContaining({ id: learner.id, active: false, selectedResult: { status: 'submitted', points: 1, possible: 1 } }),
        expect.objectContaining({ id: late.id, selectedResult: { status: 'notAssigned', points: null, possible: null } }),
      ]),
    });
    expect((await db.rpc(tutor, 'tutor_group_progress_v1', { ...selected, target_homework: randomUUID() })).data)
      .toMatchObject({ selectedWorkId: null });
  } finally {
    await db.close();
  }
});
