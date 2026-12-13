import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { createDbHarness } from './helpers';

it('counts more than one Data API page of attempts and uses Almaty week boundaries', async () => {
  const db = await createDbHarness();
  const slug = `dashboard-activity-${randomUUID()}`;
  try {
    const owner = await db.actor('dashboard-activity-owner');
    const other = await db.actor('dashboard-activity-other');
    const question = await db.scalar<string>(`
      WITH subject AS (
        INSERT INTO public.subjects (slug, name_ru, name_kk) VALUES ($1, 'Synthetic', 'Synthetic')
        RETURNING id
      ), topic AS (
        INSERT INTO public.topics (subject_id, slug, name_ru, name_kk)
        SELECT id, $1, 'Synthetic', 'Synthetic' FROM subject RETURNING id
      )
      INSERT INTO public.questions (topic_id, type, language, body)
      SELECT id, 'single', 'kk', '{"stem":"Synthetic","options":[{"id":"A","content":"A"}],"correct":"A"}'
      FROM topic RETURNING id
    `, [slug]);
    await db.execute(`
      INSERT INTO public.attempts (user_id, question_id, given_answer, is_correct, attempted_at)
      SELECT $1::uuid, $3::uuid, '"A"'::jsonb, true, '2026-12-08 20:00:00Z'::timestamptz FROM generate_series(1, 1050)
      UNION ALL
      SELECT $1, $3, '"A"'::jsonb, true, instant
      FROM unnest(ARRAY[
        '2026-12-06 18:59:59Z'::timestamptz,
        '2026-12-06 19:00:00Z'::timestamptz,
        '2026-12-09 19:00:00Z'::timestamptz
      ]) AS instant
      UNION ALL SELECT $2::uuid, $3, '"A"'::jsonb, true, '2026-12-08 20:00:00Z'::timestamptz
    `, [owner.id, other.id, question]);

    const args = { activity_day: '2026-12-09' };
    const ownerActivity = await db.rpc(owner, 'dashboard_weekly_activity_v1', args);
    expect(ownerActivity.status).toBe(200);
    expect(ownerActivity.data).toEqual([
      { activity_date: '2026-12-07', attempt_count: 1 },
      { activity_date: '2026-12-09', attempt_count: 1050 },
    ]);
    const otherActivity = await db.rpc(other, 'dashboard_weekly_activity_v1', args);
    expect(otherActivity.status).toBe(200);
    expect(otherActivity.data).toEqual([{ activity_date: '2026-12-09', attempt_count: 1 }]);
    expect((await db.rpc('anon', 'dashboard_weekly_activity_v1', args)).status).toBeGreaterThanOrEqual(400);
  } finally {
    await db.close();
  }
});
