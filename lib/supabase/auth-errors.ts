import { isAuthRetryableFetchError, type AuthError } from '@supabase/supabase-js';

export function isTemporaryAuthError(error: AuthError | null): boolean {
  const status = error?.status ?? 0;
  return isAuthRetryableFetchError(error) || status === 429 || status >= 500;
}
