import 'server-only';

import { cache } from 'react';
import { createClient } from './server';

export const getRequestClient = cache(createClient);

// React shares this lookup within one server render, including across the layout and page.
export const getRequestAuth = cache(async () => {
  const client = await getRequestClient();
  // Use the session only to obtain the bearer token. getUser still verifies
  // the current session with Auth, without holding the SDK's session lock
  // during that network request and blocking permission-scoped reads.
  const { data: { session }, error: sessionError } = await client.auth.getSession();
  if (sessionError) return { client, user: null, error: sessionError };
  const { data: { user }, error } = await client.auth.getUser(session?.access_token);
  return { client, user, error };
});
