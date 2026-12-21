import type { Page } from '@playwright/test';
import { createDbHarness, createHostedPilotDbHarness, type TestActor } from '../db/helpers';
import { bindSyntheticSession, loginAs } from './helpers';

export async function createTutorTestHarness() {
  if (process.env.APP_ENV !== 'pilot-staging') {
    return { db: await createDbHarness(), login: loginAs, hosted: false };
  }
  const projectRef = process.env.PILOT_STAGING_REF ?? '';
  const status = {
    API_URL: process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
    ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
    DB_URL: process.env.PILOT_STAGING_DB_URL ?? '',
    SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY ?? '',
  };
  const db = await createHostedPilotDbHarness(status, projectRef);
  return {
    db, hosted: true,
    login: (page: Page, actor: TestActor) => bindSyntheticSession(page, actor, status.API_URL, status.ANON_KEY),
  };
}
