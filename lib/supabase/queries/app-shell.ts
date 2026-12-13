import 'server-only';

import { cache } from 'react';
import type { Profile } from '@/types/db';
import { getRequestAuth } from '../request-auth';
import { getProfile } from '../queries';
import { getTeacherGroups } from './teacher';

export const getAppShellContext = cache(async (): Promise<{ profile: Profile | null; isTeacher: boolean }> => {
  const { client, user } = await getRequestAuth();
  if (!user) return { profile: null, isTeacher: false };

  const { data, error } = await client.rpc('app_shell_context_v1');
  if (error?.code === 'PGRST202') {
    // Allow the application and its additive migration to roll out separately.
    const [profile, groups] = await Promise.all([getProfile(), getTeacherGroups()]);
    return { profile, isTeacher: 'data' in groups && groups.data.groups.length > 0 };
  }
  if (error || !data) return { profile: null, isTeacher: false };
  return data;
});
