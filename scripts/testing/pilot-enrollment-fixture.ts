import { randomUUID } from 'node:crypto';
import type { DbHarness } from '../../tests/db/helpers';

export async function seedBackgroundEnrollment(db: DbHarness, count: number): Promise<() => Promise<void>> {
  if (process.env.APP_ENV !== 'local' && process.env.APP_ENV !== 'pilot-staging') {
    throw new Error('Bulk enrollment fixtures require isolated Supabase');
  }
  const schoolId = randomUUID();
  const prefix = `e02-enrollment-${schoolId}-`;
  const enrolled = await db.scalar<number>(`WITH school AS (
    INSERT INTO public.schools (id, name, status, timezone)
    VALUES ($1, 'Synthetic enrollment background', 'active', 'Asia/Almaty') RETURNING id
  ), students AS (
    INSERT INTO auth.users (id, email, raw_user_meta_data)
    SELECT gen_random_uuid(), $2 || n || '@example.test', '{"full_name":"Synthetic learner"}'::jsonb
    FROM generate_series(1, $3::int) AS n RETURNING id
  ), roster AS (
    INSERT INTO public.school_memberships (school_id, user_id, role)
    SELECT school.id, students.id, 'student' FROM students CROSS JOIN school RETURNING id
  ), numbered AS (
    SELECT id, (row_number() OVER (ORDER BY id) - 1) / 25 AS class_number FROM roster
  ), classes AS (
    INSERT INTO public.school_groups (school_id, name, locale, status)
    SELECT school.id, 'Background class ' || class_number, 'kk', 'active'
    FROM school CROSS JOIN (SELECT DISTINCT class_number FROM numbered) AS class_numbers
    RETURNING id, name
  ), placed AS (
    INSERT INTO public.group_memberships (school_id, group_id, school_membership_id)
    SELECT school.id, classes.id, numbered.id
    FROM numbered JOIN classes ON classes.name = 'Background class ' || numbered.class_number CROSS JOIN school
    RETURNING id
  ) SELECT count(*)::int FROM placed`, [schoolId, prefix, count]);

  const cleanup = async () => {
    await db.execute('DELETE FROM auth.users WHERE starts_with(email, $1)', [prefix]);
    await db.execute('DELETE FROM public.school_groups WHERE school_id = $1', [schoolId]);
    await db.execute('DELETE FROM public.schools WHERE id = $1', [schoolId]);
  };
  if (enrolled !== count) {
    await cleanup();
    throw new Error('Synthetic background roster has the wrong size');
  }
  return cleanup;
}
