import 'server-only';
import type { Topic } from '@/types/db';
import { createAdminClient } from '../admin';
import { getRequestAuth } from '../request-auth';

type TopicMetadata = Pick<Topic, 'id' | 'name_ru' | 'name_kk' | 'slug' | 'subject_id'>;
const topics = new Map<string, { expiresAt: number; pending: Promise<TopicMetadata | null> }>();
const topicCacheSize = 128;
const topicCacheTtlMs = 30_000;

async function loadTopicMetadata(slug: string): Promise<TopicMetadata | null> {
  // Topics are readable by all authenticated users. Share catalog metadata
  // only. This read never returns questions or learner data.
  const client = createAdminClient();
  const { data, error } = await client.from('topics').select('id, name_ru, name_kk, slug, subject_id').eq('slug', slug).maybeSingle();
  if (error) {
    console.error('Trusted topic metadata unavailable', { code: error.code });
    throw new Error('Could not load topic');
  }
  return data;
}

export async function getTopicMetadata(slug: string): Promise<TopicMetadata | null> {
  if (!(await getRequestAuth()).user) return null;
  const now = performance.now();
  const cached = topics.get(slug);
  if (cached && cached.expiresAt > now) return cached.pending;

  topics.delete(slug);
  if (topics.size >= topicCacheSize) {
    const oldest = topics.keys().next().value;
    if (oldest !== undefined) topics.delete(oldest);
  }
  const pending = loadTopicMetadata(slug).catch((error: unknown) => {
    if (topics.get(slug)?.pending === pending) topics.delete(slug);
    throw error;
  });
  topics.set(slug, { expiresAt: now + topicCacheTtlMs, pending });
  return pending;
}
