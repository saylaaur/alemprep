import { randomUUID } from 'node:crypto';
import type { DbHarness } from '../db/helpers';

export async function seedTutorBoardLesson(db: DbHarness) {
  const [tutor, otherTutor, operator, pupil] = await Promise.all(
    ['teacher', 'other-teacher', 'operator', 'pupil'].map((role) => db.actor(`board-${role}`)),
  );
  await db.execute("INSERT INTO public.tutor_staff(user_id, role) VALUES ($1,'tutor'),($2,'tutor'),($3,'operator')",
    [tutor.id, otherTutor.id, operator.id]);
  await db.execute("UPDATE public.profiles SET second_subject='physics' WHERE id IN ($1,$2,$3)", [tutor.id, otherTutor.id, pupil.id]);
  const groupName = `Synthetic board ${randomUUID().slice(0, 8)}`;
  const group = await db.rpc(tutor, 'tutor_create_group_v1', {
    group_name: groupName, group_locale: 'kk', group_seats: 5,
  });
  if (group.status !== 200 || typeof group.data !== 'string') throw new Error('Could not create synthetic board group');
  const payment = await db.rpc(operator, 'tutor_record_payment_v1', {
    target_group: group.data, student_email: pupil.email, reference: randomUUID(), days: 30,
  });
  if (payment.status !== 200) throw new Error('Could not grant synthetic pupil access');
  const lessonTitle = 'Synthetic algebra lesson';
  const lesson = await db.rpc(tutor, 'tutor_schedule_lesson_v1', {
    target_group: group.data, lesson_title: lessonTitle, lesson_start: new Date(Date.now() + 4 * 60_000).toISOString(),
    duration_minutes: 50, lesson_meet_url: 'https://meet.google.com/abc-defg-hij',
  });
  if (lesson.status !== 200 || typeof lesson.data !== 'string') throw new Error('Could not create synthetic board lesson');
  return { tutor, otherTutor, operator, pupil, groupName, groupId: group.data, lessonId: lesson.data, lessonTitle };
}
