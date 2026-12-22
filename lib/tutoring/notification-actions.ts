'use server';

import { getRequestAuth } from '@/lib/supabase/request-auth';
import { isTutorPilotEnabled } from './access';
import { notificationKey } from './notifications';

export async function dismissTutorNotification(input: { id: string; kind: string }): Promise<boolean> {
  const notice = notificationKey.safeParse(input);
  if (!notice.success || !isTutorPilotEnabled()) return false;

  const { client, user } = await getRequestAuth();
  if (!user) return false;
  const { error } = await client.rpc('tutor_dismiss_notification_v1', {
    target_id: notice.data.id, target_kind: notice.data.kind,
  });
  return !error;
}
