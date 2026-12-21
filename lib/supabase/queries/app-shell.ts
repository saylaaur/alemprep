import 'server-only';

import { cache } from 'react';
import type { Profile } from '@/types/db';
import { getRequestAuth, getRequestClient } from '../request-auth';
import { getProfile } from '../queries';
import { getTeacherGroups } from './teacher';

export const getAppShellContext = cache(async (): Promise<{ profile: Profile | null; isTeacher: boolean }> => {
  const client = await getRequestClient();
  // The RPC derives its scope from auth.uid(). Its result stays server-side
  // until Auth confirms the current session.
  const [{ user }, { data, error }] = await Promise.all([
    getRequestAuth(),
    client.rpc('app_shell_context_v1'),
  ]);
  if (!user) return { profile: null, isTeacher: false };
  if (error?.code === 'PGRST202') {
    // Allow the application and its additive migration to roll out separately.
    const [profile, groups] = await Promise.all([getProfile(), getTeacherGroups()]);
    return { profile, isTeacher: 'data' in groups && groups.data.groups.length > 0 };
  }
  if (error || !data) return { profile: null, isTeacher: false };
  return data;
});
