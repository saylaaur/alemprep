import 'server-only';

import { isLocalMode } from '@/lib/data-mode';
import { isTemporaryAuthError } from '@/lib/supabase/auth-errors';
import { getRequestAuth } from '@/lib/supabase/request-auth';

export type Actor = { id: string };

/** The authenticated actor always comes from Supabase Auth, never client input. */
export async function getActor({ throwOnTemporaryAuthError = false } = {}): Promise<Actor | null> {
  if (isLocalMode()) return null;
  const { user, error } = await getRequestAuth();
  if (throwOnTemporaryAuthError && isTemporaryAuthError(error)) {
    throw new Error('Authentication is temporarily unavailable');
  }
  if (error || !user) return null;
  return { id: user.id };
}
