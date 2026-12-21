import { AuthRetryableFetchError, AuthSessionMissingError } from '@supabase/supabase-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getActor } from './actor';

const { getRequestAuth } = vi.hoisted(() => ({ getRequestAuth: vi.fn() }));
vi.mock('@/lib/supabase/request-auth', () => ({ getRequestAuth }));

beforeEach(() => vi.stubEnv('NEXT_PUBLIC_DATA_MODE', ''));
afterEach(() => vi.unstubAllEnvs());

it('surfaces an Auth outage to retryable learning callers', async () => {
  getRequestAuth.mockResolvedValueOnce({ user: null, error: new AuthRetryableFetchError('connection lost', 0) });
  await expect(getActor({ throwOnTemporaryAuthError: true })).rejects.toThrow('Authentication is temporarily unavailable');
});

it('keeps a missing session unauthenticated', async () => {
  getRequestAuth.mockResolvedValueOnce({ user: null, error: new AuthSessionMissingError() });
  await expect(getActor({ throwOnTemporaryAuthError: true })).resolves.toBeNull();
});
