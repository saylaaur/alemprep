import { randomUUID } from 'node:crypto';
import type { DbHarness } from '../db/helpers';

export async function seedTutorHomeworkTopic(db: DbHarness, hosted = false) {
  const token = hosted ? 'e02-staging-tutoring' : randomUUID();
  if (hosted) {
    const existing = await db.scalar<string | null>('SELECT id FROM public.topics WHERE slug = $1', [`homework-${token}`]);
    if (existing) return existing;
  }
  const family = randomUUID();
  const topicId = await db.scalar<string>(`INSERT INTO public.topics(subject_id, slug, name_ru, name_kk, sort_order)
    SELECT id, $1, 'Домашний тест', 'Үй тапсырмасы тесті', 9999 FROM public.subjects WHERE slug = 'math'
    RETURNING id`, [`homework-${token}`]);
  for (const locale of ['ru', 'kk'] as const) {
    const stem = locale === 'ru' ? 'Вычисли два плюс два' : 'Екіге екіні қос';
    const body = { stem, options: [{ id: 'A', content: '4' }, { id: 'B', content: '5' }] };
    await db.execute(`WITH question AS (
      INSERT INTO public.questions(topic_id, language, type, body, is_published)
      VALUES ($1,$2,'single',$4,true) RETURNING id
    ), version AS (
      INSERT INTO public.question_versions(question_id, family_id, revision, locale, type, public_body, grading_body, explanation, content_hash)
      SELECT id, $3, 1, $2, 'single', $5, $4, '{"blocks":[{"type":"text","value":"Private synthetic explanation"}]}', $6
      FROM question RETURNING id
    ) INSERT INTO public.question_publications(question_version_id, status) SELECT id,'approved' FROM version`,
    [topicId, locale, family, JSON.stringify({ ...body, correct: 'A' }), JSON.stringify(body), `${token}-${locale}`]);
  }
  return topicId;
}
