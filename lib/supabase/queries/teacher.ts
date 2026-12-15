import 'server-only';
import { z } from 'zod';
import { getRequestAuth, getRequestClient } from '@/lib/supabase/request-auth';
import { isTemporaryAuthError } from '@/lib/supabase/auth-errors';
import { teacherGroupsSchema, teacherRosterSchema, type TeacherGroup, type TeacherRoster } from '@/lib/teacher/contracts';

type TeacherError = 'unauthenticated' | 'temporarily-unavailable' | 'not-found';
type DashboardRead = { data: unknown } | { error: TeacherError };

async function readDashboard(groupId: string | null): Promise<DashboardRead> {
  try {
    const client = await getRequestClient();
    // The RPC enforces current school and class permissions itself. Overlap it
    // with the fresh Auth check, and expose nothing unless both succeed.
    const [{ user, error: authError }, { data, error }] = await Promise.all([
      getRequestAuth(),
      client.rpc('pilot_teacher_dashboard_v1', { target_group_id: groupId }),
    ]);
    if (isTemporaryAuthError(authError)) return { error: 'temporarily-unavailable' };
    if (authError || !user) return { error: 'unauthenticated' };
    if (error) return { error: 'temporarily-unavailable' };
    if (data?.error === 'not-found') return { error: 'not-found' };
    return { data };
  } catch { return { error: 'temporarily-unavailable' }; }
}
export async function getTeacherGroups(): Promise<{ data: { groups: TeacherGroup[] } } | { error: TeacherError }> {
  const result = await readDashboard(null);
  if ('error' in result) return result;
  const parsed = teacherGroupsSchema.safeParse(result.data);
  return parsed.success ? { data: parsed.data } : { error: 'temporarily-unavailable' as const };
}
export async function getTeacherRoster(groupId: string): Promise<{ data: TeacherRoster } | { error: TeacherError }> {
  if (!z.uuid().safeParse(groupId).success) return { error: 'not-found' as const };
  const result = await readDashboard(groupId);
  if ('error' in result) return result;
  const parsed = teacherRosterSchema.safeParse(result.data);
  return parsed.success ? { data: parsed.data } : { error: 'temporarily-unavailable' as const };
}
