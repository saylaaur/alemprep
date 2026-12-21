import 'server-only';

import { createAdminClient } from '@/lib/supabase/admin';
import { decodeImmutableLearningVersion } from '@/lib/learning/repository';
import type { QuestionVersion } from '@/lib/content/versions';
import { homeworkDetail, type HomeworkDetail } from './homework-contracts';

/** Only pass an actor taken from the verified server-side Auth session. */
export async function readIssuedHomework(actor: string, workId: string): Promise<
  { detail: HomeworkDetail; versions: QuestionVersion[] } | { error: 'denied' | 'unavailable' }
> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc('tutor_homework_detail_v1', { actor, work_id: workId });
  if (error) return { error: 'unavailable' as const };
  if (data === null) return { error: 'denied' as const };
  const parsed = homeworkDetail.safeParse(data);
  if (!parsed.success) return { error: 'unavailable' as const };
  const { items, ...detail } = parsed.data;
  const versions = items.map(decodeImmutableLearningVersion).flatMap((item) =>
    item?.approvalStatus === 'approved' && item.version.locale === detail.locale ? [item.version] : []
  );
  return { detail, versions };
}
