import 'server-only';
import { isLearningEnabled } from '@/lib/learning/feature-flag';
import { getTopicsForSubject, topicName } from '@/lib/supabase/queries';
import type { Locale } from '@/types/db';

export async function getClassPracticeTopics(locale: Locale) {
  return isLearningEnabled() ? getAvailableMathPracticeTopics(locale) : [];
}

export async function getAvailableMathPracticeTopics(locale: Locale) {
  try {
    const topics = await getTopicsForSubject('math', locale);
    return topics
      .filter((topic) => topic.question_count > 0)
      .map((topic) => ({ slug: topic.slug, label: topicName(topic, locale) }));
  } catch {
    return [];
  }
}
