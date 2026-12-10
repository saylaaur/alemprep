import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Pool, type PoolClient } from 'pg';
import { assertSafeDbConnectionString, assertSafeDbTestTarget, PRODUCTION_SUPABASE_PROJECT_REF } from './test-target';

const execFileAsync = promisify(execFile);

type LocalSupabaseStatus = {
  API_URL?: string;
  ANON_KEY?: string;
  DB_URL?: string;
  SERVICE_ROLE_KEY?: string;
};

export type TestActor = {
  id: string;
  email: string;
  password: string;
  accessToken: string;
  refreshToken: string;
};

export type DbResponse = {
  status: number;
  data: unknown;
};

export type DbConnection = {
  backendPid: number;
  execute(sql: string, params?: unknown[]): Promise<void>;
  scalar<T extends string | number | boolean | null>(sql: string, params?: unknown[]): Promise<T>;
  release(): void;
};

export type DbHarness = {
  adminClient(): SupabaseClient;
  actor(label: string): Promise<TestActor>;
  rest(actor: TestActor | null, path: string, init?: RequestInit): Promise<DbResponse>;
  rpc(actor: TestActor | 'service' | 'anon', name: string, args: Record<string, unknown>): Promise<DbResponse>;
  execute(sql: string, params?: unknown[]): Promise<void>;
  scalar<T extends string | number | boolean | null>(sql: string, params?: unknown[]): Promise<T>;
  connection(): Promise<DbConnection>;
  close(): Promise<void>;
};

function requireStatusValue(status: LocalSupabaseStatus, key: keyof LocalSupabaseStatus): string {
  const value = status[key];
  if (!value) throw new Error(`local Supabase status did not provide ${key}`);
  return value;
}

function dbTargetEnv() {
  return {
    APP_ENV: process.env.APP_ENV,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  };
}

async function readLocalStatus(): Promise<Required<LocalSupabaseStatus>> {
  const cliPath = `${process.cwd()}/node_modules/.bin/supabase`;
  const { stdout } = await execFileAsync(cliPath, ['status', '--output', 'json'], {
    cwd: process.cwd(),
  });
  const status = JSON.parse(stdout) as LocalSupabaseStatus;
  return {
    API_URL: requireStatusValue(status, 'API_URL'),
    ANON_KEY: requireStatusValue(status, 'ANON_KEY'),
    DB_URL: requireStatusValue(status, 'DB_URL'),
    SERVICE_ROLE_KEY: requireStatusValue(status, 'SERVICE_ROLE_KEY'),
  };
}

function parseResponse(text: string): unknown {
  if (text.length === 0) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function requestUrl(apiUrl: URL, path: string): URL {
  if (!path.startsWith('/')) throw new Error('test REST paths must start with /');
  const url = new URL(path, apiUrl);
  if (url.origin !== apiUrl.origin) throw new Error('test REST path must stay on the local API origin');
  return url;
}

function authHeaders(apiKey: string, accessToken: string, init?: RequestInit): Headers {
  const headers = new Headers(init?.headers);
  headers.set('apikey', apiKey);
  headers.set('authorization', `Bearer ${accessToken}`);
  headers.set('accept', 'application/json');
  return headers;
}

/**
 * Creates only local synthetic accounts. assertSafeDbTestTarget executes before
 * the CLI status call, client construction, or any request.
 */
export async function createDbHarness(): Promise<DbHarness> {
  const apiUrl = assertSafeDbTestTarget(dbTargetEnv());
  const status = await readLocalStatus();
  if (status.API_URL !== apiUrl.origin) {
    throw new Error('local Supabase CLI status does not match the guarded test target');
  }
  const dbUrl = assertSafeDbConnectionString(status.DB_URL);
  return connectSyntheticDbHarness(apiUrl, dbUrl, status);
}

/** Separate entry point for the operator-provisioned, synthetic-only pilot project. */
export async function createHostedPilotDbHarness(status: Required<LocalSupabaseStatus>, projectRef: string): Promise<DbHarness> {
  if (process.env.APP_ENV !== 'pilot-staging' || projectRef === PRODUCTION_SUPABASE_PROJECT_REF ||
      !/^[a-z]{20}$/.test(projectRef) || status.API_URL !== `https://${projectRef}.supabase.co`) {
    throw new Error('invalid hosted pilot project');
  }
  const dbUrl = new URL(status.DB_URL);
  const sessionPooler = /^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(dbUrl.hostname) &&
    dbUrl.username === `postgres.${projectRef}`;
  const directHost = dbUrl.hostname === `db.${projectRef}.supabase.co` && dbUrl.username === 'postgres';
  if (dbUrl.protocol !== 'postgresql:' || dbUrl.port !== '5432' || dbUrl.pathname !== '/postgres' ||
      dbUrl.search !== '?sslmode=verify-full' || (!sessionPooler && !directHost)) {
    throw new Error('invalid hosted pilot PostgreSQL target');
  }
  const rootCert = process.env.PILOT_STAGING_DB_CA;
  if (!rootCert) throw new Error('missing hosted pilot PostgreSQL CA');
  dbUrl.searchParams.set('sslrootcert', rootCert);
  for (const [key, role] of [[status.ANON_KEY, 'anon'], [status.SERVICE_ROLE_KEY, 'service_role']]) {
    const claims = JSON.parse(Buffer.from(key.split('.')[1] ?? '', 'base64url').toString('utf8'));
    if (claims.ref !== projectRef || claims.role !== role) throw new Error('staging credentials do not match project');
  }
  const db = connectSyntheticDbHarness(new URL(status.API_URL), dbUrl, status);
  try {
    const realAccounts = await db.scalar<number>(`SELECT count(*)::int FROM auth.users
      WHERE email IS NULL OR email NOT LIKE 'e02-%@example.test'`);
    if (realAccounts !== 0) throw new Error('hosted pilot load requires synthetic accounts only');
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}

function connectSyntheticDbHarness(apiUrl: URL, dbUrl: URL, status: Required<LocalSupabaseStatus>): DbHarness {
  const admin = createClient(apiUrl.origin, status.SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const pool = new Pool({ connectionString: dbUrl.toString(), connectionTimeoutMillis: 8_000 });
  const createdUserIds: string[] = [];
  let closed = false;

  return {
    adminClient() {
      return admin;
    },

    async actor(label) {
      if (!/^[a-z0-9-]+$/i.test(label)) throw new Error('test actor label must be alphanumeric or hyphenated');
      const id = randomUUID();
      const email = `e02-${label}-${id}@example.test`;
      const password = `AlemPrep-${id}-9a!`;
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      });
      if (error || !data.user) throw new Error(error?.message ?? 'local synthetic user was not created');
      createdUserIds.push(data.user.id);

      const client = createClient(apiUrl.origin, status.ANON_KEY, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const login = await client.auth.signInWithPassword({ email, password });
      const accessToken = login.data.session?.access_token;
      const refreshToken = login.data.session?.refresh_token;
      if (login.error || !accessToken || !refreshToken) {
        throw new Error(login.error?.message ?? 'local synthetic user did not receive a session');
      }
      return { id: data.user.id, email, password, accessToken, refreshToken };
    },

    async rest(actor, path, init) {
      const response = await fetch(requestUrl(apiUrl, `/rest/v1${path}`), {
        ...init,
        headers: authHeaders(status.ANON_KEY, actor?.accessToken ?? status.ANON_KEY, init),
      });
      return { status: response.status, data: parseResponse(await response.text()) };
    },

    async rpc(actor, name, args) {
      if (!/^[a-z_][a-z0-9_]*$/i.test(name)) throw new Error('test RPC name is invalid');
      const accessToken = actor === 'service'
        ? status.SERVICE_ROLE_KEY
        : actor === 'anon'
          ? status.ANON_KEY
          : actor.accessToken;
      const response = await fetch(requestUrl(apiUrl, `/rest/v1/rpc/${name}`), {
        method: 'POST',
        headers: {
          ...Object.fromEntries(authHeaders(status.ANON_KEY, accessToken)),
          'content-type': 'application/json',
        },
        body: JSON.stringify(args),
      });
      return { status: response.status, data: parseResponse(await response.text()) };
    },

    async scalar<T extends string | number | boolean | null>(sql: string, params: unknown[] = []) {
      const result = await pool.query<Record<string, T>>(sql, params);
      const row = result.rows[0];
      if (!row) return null as T;
      const [value] = Object.values(row);
      return value ?? (null as T);
    },

    async execute(sql: string, params: unknown[] = []) {
      await pool.query(sql, params);
    },

    async connection() {
      const client: PoolClient = await pool.connect();
      const pid = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      await client.query("SET statement_timeout = '8s'");
      return {
        backendPid: pid.rows[0]!.pid,
        async execute(sql: string, params: unknown[] = []) {
          await client.query(sql, params);
        },
        async scalar<T extends string | number | boolean | null>(sql: string, params: unknown[] = []) {
          const result = await client.query<Record<string, T>>(sql, params);
          return Object.values(result.rows[0] ?? {})[0] ?? (null as T);
        },
        release() {
          client.release();
        },
      };
    },

    async close() {
      if (closed) return;
      closed = true;
      try {
        // Pilot assignments deliberately retain history in production. The
        // harness deletes only its synthetic dependency graph in FK order.
        // A dedicated transaction uses replica mode solely for this teardown:
        // production immutability triggers correctly prohibit deleting a
        // published assignment, while test accounts must not accumulate.
        if (createdUserIds.length > 0) {
          const tables = await pool.query<{ table_name: string }>(
            `SELECT table_name FROM information_schema.tables
             WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
            [[
              'attempts', 'reward_ledger', 'operation_receipts', 'pilot_learning_receipts', 'session_items', 'sessions', 'audit_events',
              'pilot_provision_receipts', 'assignment_participants', 'assignments', 'school_memberships',
            ]],
          );
          const existingTables = new Set(tables.rows.map((row) => row.table_name));
          const cleanup = await pool.connect();
          try {
            await cleanup.query('BEGIN');
            await cleanup.query("SET LOCAL session_replication_role = 'replica'");
            if (existingTables.has('pilot_provision_receipts')) {
              await cleanup.query(
                `DELETE FROM public.pilot_provision_receipts WHERE operator_id = ANY($1::uuid[])`, [createdUserIds],
              );
            }
            if (existingTables.has('attempts')) {
              await cleanup.query(`DELETE FROM public.attempts WHERE user_id = ANY($1::uuid[])`, [createdUserIds]);
            }
            if (existingTables.has('reward_ledger')) {
              await cleanup.query(`DELETE FROM public.reward_ledger WHERE user_id = ANY($1::uuid[])`, [createdUserIds]);
            }
            if (existingTables.has('operation_receipts')) {
              await cleanup.query(`DELETE FROM public.operation_receipts WHERE actor_id = ANY($1::uuid[])`, [createdUserIds]);
            }
            if (existingTables.has('pilot_learning_receipts')) {
              await cleanup.query(`DELETE FROM public.pilot_learning_receipts WHERE actor_id = ANY($1::uuid[])`, [createdUserIds]);
            }
            if (existingTables.has('audit_events')) {
              const auditPredicates = ['actor_id = ANY($1::uuid[])'];
              if (existingTables.has('sessions')) {
                auditPredicates.push(`entity_type = 'session' AND entity_id IN (
                  SELECT id FROM public.sessions WHERE user_id = ANY($1::uuid[])
                )`);
              }
              if (existingTables.has('assignments') && existingTables.has('school_memberships')) {
                auditPredicates.push(`entity_type = 'assignment' AND entity_id IN (
                  SELECT assignment.id FROM public.assignments AS assignment
                  JOIN public.school_memberships AS membership ON membership.id = assignment.created_by_membership_id
                  WHERE membership.user_id = ANY($1::uuid[])
                )`);
              }
              await cleanup.query(
                `DELETE FROM public.audit_events WHERE ${auditPredicates.map((predicate) => `(${predicate})`).join(' OR ')}`,
                [createdUserIds],
              );
            }
            if (existingTables.has('session_items') && existingTables.has('sessions')) {
              await cleanup.query(
                `DELETE FROM public.session_items WHERE session_id IN (
                   SELECT id FROM public.sessions WHERE user_id = ANY($1::uuid[])
                 )`, [createdUserIds],
              );
            }
            if (existingTables.has('sessions')) {
              await cleanup.query(`DELETE FROM public.sessions WHERE user_id = ANY($1::uuid[])`, [createdUserIds]);
            }
            if (existingTables.has('assignment_participants') && existingTables.has('assignments') && existingTables.has('school_memberships')) {
              await cleanup.query(
                `DELETE FROM public.assignment_participants
                 WHERE user_id = ANY($1::uuid[]) OR assignment_id IN (
                   SELECT assignment.id FROM public.assignments AS assignment
                   JOIN public.school_memberships AS membership ON membership.id = assignment.created_by_membership_id
                   WHERE membership.user_id = ANY($1::uuid[])
                 )`, [createdUserIds],
              );
            }
            if (existingTables.has('assignments') && existingTables.has('school_memberships')) {
              await cleanup.query(
                `DELETE FROM public.assignments
                 WHERE created_by_membership_id IN (
                   SELECT id FROM public.school_memberships WHERE user_id = ANY($1::uuid[])
                 )`, [createdUserIds],
              );
            }
            if (existingTables.has('school_memberships')) {
              await cleanup.query(
                `DELETE FROM public.group_memberships WHERE school_membership_id IN (
                   SELECT id FROM public.school_memberships WHERE user_id = ANY($1::uuid[])
                 )`, [createdUserIds],
              );
              await cleanup.query(
                `DELETE FROM public.group_teachers WHERE school_membership_id IN (
                   SELECT id FROM public.school_memberships WHERE user_id = ANY($1::uuid[])
                 )`, [createdUserIds],
              );
              await cleanup.query(
                `DELETE FROM public.group_invites WHERE created_by_membership_id IN (
                   SELECT id FROM public.school_memberships WHERE user_id = ANY($1::uuid[])
                 )`, [createdUserIds],
              );
              await cleanup.query(
                `DELETE FROM public.school_memberships WHERE user_id = ANY($1::uuid[])`, [createdUserIds],
              );
            }
            await cleanup.query('COMMIT');
          } catch (error) {
            await cleanup.query('ROLLBACK');
            throw error;
          } finally {
            cleanup.release();
          }
        }
        for (const id of createdUserIds) {
          const { error } = await admin.auth.admin.deleteUser(id);
          if (error) throw new Error(`failed to delete local synthetic user: ${error.message}`);
        }
      } finally {
        await pool.end();
      }
    },
  };
}
