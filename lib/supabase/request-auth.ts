import 'server-only';

import { cache } from 'react';
import { createClient } from './server';

export const getRequestClient = cache(createClient);

// React shares this lookup within one server render, including across the layout and page.
export const getRequestAuth = cache(async () => {
  const client = await getRequestClient();
  const { data: { user }, error } = await client.auth.getUser();
  return { client, user, error };
});
