import { expect, it, vi } from 'vitest';
import { AuthRetryableFetchError } from '@supabase/supabase-js';

const { getRequestAuth, rpc } = vi.hoisted(() => ({ getRequestAuth: vi.fn(), rpc: vi.fn() }));
vi.mock('../request-auth', () => ({ getRequestAuth, getRequestClient: async () => ({ rpc }) }));

import { getTeacherGroups } from './teacher';

it('starts the authorized report RPC while Auth is pending and withholds results if Auth fails', async () => {
  const { promise, resolve } = Promise.withResolvers<{ user: null; error: AuthRetryableFetchError }>();
  getRequestAuth.mockReturnValueOnce(promise);
  rpc.mockResolvedValueOnce({ data: { groups: [] }, error: null });

  const pending = getTeacherGroups();
  await vi.waitFor(() => expect(rpc).toHaveBeenCalledWith('pilot_teacher_dashboard_v1', { target_group_id: null }));
  resolve({ user: null, error: new AuthRetryableFetchError('Auth timed out', 0) });
  await expect(pending).resolves.toEqual({ error: 'temporarily-unavailable' });
});
