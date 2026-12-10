import 'server-only';

import { cache } from 'react';
import { createClient } from './server';

// React shares this lookup within one server render, including across the layout and page.
export const getRequestAuth = cache(async () => {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  return { client, user, error };
});
