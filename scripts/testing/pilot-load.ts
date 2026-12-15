import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createServerClient } from '@supabase/ssr';
import { chromium } from 'playwright';
import { z } from 'zod';
import { createDbHarness, createHostedPilotDbHarness, type DbHarness, type TestActor } from '../../tests/db/helpers';
import type { StartInput, SubmitInput } from '../../lib/learning/contracts';
import { seedPilotSchoolPair, type PilotSchoolPair } from '../../tests/fixtures/pilot-school';
import { seedBackgroundEnrollment } from './pilot-enrollment-fixture';
import kk from '../../messages/kk.json';

const loopbackApi = 'http://127.0.0.1:54321';
const hosted = process.env.APP_ENV === 'pilot-staging';
const api = hosted ? process.env.NEXT_PUBLIC_SUPABASE_URL ?? '' : loopbackApi;
const port = process.env.PILOT_LOAD_PORT ?? '3104';
const cohort = Number(process.env.PILOT_LOAD_STUDENTS ?? '1000');
const enrolled = Number(process.env.PILOT_LOAD_ENROLLED ?? cohort);
const scenario = process.env.PILOT_LOAD_SCENARIO ?? 'paced';
const concurrent = scenario === 'concurrent';
const classSize = 25;
const pacedWindows = { 10: 2, 100: 8, 500: 30, 1000: 50 };
const burstWindows = { 10: 1, 100: 1, 500: 2, 1000: 3 };
const origin = hosted ? process.env.PILOT_STAGING_ORIGIN ?? '' : `http://127.0.0.1:${port}`;
const bypass = hosted ? process.env.PILOT_STAGING_VERCEL_BYPASS : undefined;
const oidc = hosted && !bypass ? process.env.VERCEL_OIDC_TOKEN : undefined;
const stagingHeaders: Record<string, string> = bypass
  ? { 'x-vercel-protection-bypass': bypass }
  : oidc ? { 'x-vercel-trusted-oidc-idp-token': oidc } : {};
const startedSchema = z.object({ sessions: z.tuple([z.object({
  id: z.uuid(), items: z.tuple([z.object({ id: z.uuid() })]),
})]) });
const receiptSchema = z.object({ sessionId: z.uuid(), score: z.literal(1) });
const activeSchema = z.object({ status: z.literal('active'), session: z.object({ id: z.uuid() }) });
const reviewSchema = z.object({ receipt: receiptSchema });
const resultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), value: z.unknown() }),
  z.object({ ok: z.literal(false), error: z.string().regex(/^[a-z-]{1,40}$/) }),
]);

type BrowserSession = { id: string; cookies: { name: string; value: string; url: string }[]; header: string };
type ReportTarget = { path: string; pupils: number };

class StepError extends Error {}

function setupErrorCode(error: unknown): string {
  if (error instanceof StepError) return error.message;
  if (error instanceof Error && 'code' in error && typeof error.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(error.code)) {
    return error.code;
  }
  return 'unexpected-error';
}

async function browserSession(actor: TestActor, anonKey: string): Promise<BrowserSession> {
  const cookies: BrowserSession['cookies'] = [];
  const client = createServerClient(api, anonKey, { cookies: {
    getAll: () => [],
    setAll: (values: { name: string; value: string }[]) => {
      cookies.push(...values.map(({ name, value }) => ({ name, value, url: origin })));
    },
  } });
  const { error } = await client.auth.setSession({ access_token: actor.accessToken, refresh_token: actor.refreshToken });
  if (error || cookies.length === 0) throw new StepError('synthetic-auth-setup');
  return { id: actor.id, cookies, header: cookies.map(({ name, value }) => `${name}=${encodeURIComponent(value)}`).join('; ') };
}

async function seedTopic(db: DbHarness, slug: string) {
  await db.execute(`WITH topic AS (
    INSERT INTO public.topics (subject_id, slug, name_ru, name_kk)
    SELECT id, $1, 'Тестовая практика', 'Сынақ жаттығуы' FROM public.subjects WHERE slug = 'math'
    RETURNING id
  ), source AS (
    INSERT INTO public.questions (topic_id, type, language, body, is_published)
    SELECT id, 'single', 'kk', jsonb_build_object('stem', 'Сынақ сұрағы ' || n,
      'options', '[{"id":"A","content":"4"},{"id":"B","content":"5"}]'::jsonb, 'correct', 'A'), true
    FROM topic CROSS JOIN generate_series(1, 20) AS n RETURNING id, body
  ), versions AS (
    INSERT INTO public.question_versions (question_id, family_id, revision, locale, type, public_body, grading_body, explanation, content_hash)
    SELECT id, gen_random_uuid(), 1, 'kk', 'single', body - 'correct', body,
      '{"blocks":[{"type":"text","value":"2 + 2 = 4"}]}'::jsonb, 'load:' || id::text FROM source RETURNING id
  ) INSERT INTO public.question_publications (question_version_id, status) SELECT id, 'approved' FROM versions`, [slug]);
}

async function seedClasses(db: DbHarness, school: PilotSchoolPair, students: BrowserSession[]): Promise<ReportTarget[]> {
  const reports: ReportTarget[] = [];
  for (let offset = 0; offset < students.length; offset += classSize) {
    const pupils = students.slice(offset, offset + classSize);
    const groupId = await db.scalar<string>(`WITH class AS (
      INSERT INTO public.school_groups (school_id, name, locale, status) VALUES ($1, $2, 'kk', 'active') RETURNING id
    ), school_members AS (
      INSERT INTO public.school_memberships (school_id, user_id, role)
      SELECT $1, pupil, 'student' FROM unnest($4::uuid[]) AS pupil RETURNING id
    ), roster AS (
      INSERT INTO public.group_memberships (school_id, group_id, school_membership_id)
      SELECT $1, class.id, school_members.id FROM class CROSS JOIN school_members
    ) INSERT INTO public.group_teachers (school_id, group_id, school_membership_id)
    SELECT $1, id, $3 FROM class RETURNING group_id`, [school.schoolA, `Synthetic class ${reports.length + 1}`,
      school.teacherMembershipA, pupils.map(({ id }) => id)]);
    reports.push({ path: `/kk/teacher/groups/${groupId}/export`, pupils: pupils.length });
  }
  return reports;
}

// Use a real phone-sized browser once to verify the flow and discover the action IDs for this build.
async function probePractice(path: string, pupil: BrowserSession) {
  const browser = await chromium.launch({ ...(process.env.CI ? {} : { channel: 'chrome' }), headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.addCookies(pupil.cookies);
    if (bypass) {
      const response = await context.request.get(`${origin}/kk/login`, {
        headers: { ...stagingHeaders, 'x-vercel-set-bypass-cookie': 'true' }, maxRedirects: 0,
      });
      if (response.status() >= 400) throw new StepError('preview-browser-auth-unavailable');
    }
    if (oidc) {
      // Keep Preview credentials on this origin, including when it redirects.
      await context.route((url) => url.origin === origin, async (route) => {
        const response = await route.fetch({
          headers: { ...await route.request().allHeaders(), ...stagingHeaders },
          maxRedirects: 0,
        });
        await route.fulfill({ response });
      });
    }
    const page = await context.newPage();
    const actions = new Set<string>();
    page.on('request', (request) => {
      const id = request.headers()['next-action'];
      if (request.url() === origin + path && request.method() === 'POST' && id) actions.add(id);
    });
    let response = await page.goto(origin + path);
    if (hosted && response?.status() === 503) {
      // This browser probe runs before the measured cohort. Keep its retry visible in the run log.
      console.log(JSON.stringify({ probe: 'practice-page', httpStatus: 503, retrying: true }));
      await delay(5_000);
      response = await page.goto(origin + path);
    }
    if (!response?.ok()) throw new StepError(`practice-probe-http-${response?.status() ?? 0}`);
    if (new URL(page.url()).pathname !== path) throw new StepError('practice-probe-redirect');
    await page.getByRole('radio', { name: 'A 4', exact: true }).click({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Тексеру', exact: true }).click({ timeout: 15_000 });
    const score = page.getByTestId('learning-score');
    await score.waitFor({ timeout: 15_000 });
    if (actions.size !== 4 || (await score.textContent())?.trim() !== '1 / 1') throw new StepError('practice-probe');
    return [...actions] as [string, string, string, string];
  } finally {
    await browser.close();
  }
}

async function callAction<T>(path: string, session: BrowserSession, id: string, input: unknown, output: z.ZodType<T>) {
  const response = await fetch(origin + path, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(18_000),
    headers: { ...stagingHeaders, cookie: session.header, origin, accept: 'text/x-component', 'next-action': id, 'content-type': 'text/plain;charset=UTF-8' },
    body: JSON.stringify([input]),
  });
  const body = await response.text();
  if (!response.ok) throw new StepError(`http-${response.status}`);
  for (const line of body.split('\n')) {
    const payload = line.slice(line.indexOf(':') + 1);
    if (!payload.startsWith('{')) continue;
    let record: unknown;
    try { record = JSON.parse(payload); } catch { continue; }
    const result = resultSchema.safeParse(record);
    if (!result.success) continue;
    if (!result.data.ok) throw new StepError(result.data.error);
    const verified = output.safeParse(result.data.value);
    if (!verified.success) throw new StepError('unexpected-data');
    return verified.data;
  }
  throw new StepError('unexpected-response');
}

async function runStage(db: DbHarness, students: BrowserSession[], windowSeconds: number, slug: string, path: string,
  [start, state, submit, review]: Awaited<ReturnType<typeof probePractice>>, teacher: BrowserSession, reports: ReportTarget[]) {
  const sessionIds = new Set<string>();
  const errors = new Map<string, number>();
  const durations = new Map<string, number[]>();
  const confirmedByClass = reports.map(() => 0);
  let reviewed = 0;
  let active = 0;
  let peakActive = 0;
  let pendingStarts = students.length;
  let releaseStarts: () => void;
  const allStarted = new Promise<void>((resolve) => { releaseStarts = resolve; });

  async function measure<T>(name: string, run: () => Promise<T>) {
    const startTime = performance.now();
    try { return await run(); }
    catch (error) {
      const code = error instanceof Error && error.cause && typeof error.cause === 'object' && 'code' in error.cause
        ? String(error.cause.code) : '';
      let reason = 'transport-failure';
      if (error instanceof StepError) reason = error.message;
      else if (error instanceof Error && error.name === 'TimeoutError') reason = 'timeout';
      else if (/^[A-Z0-9_]{1,32}$/.test(code)) reason = code;
      const key = `${name}:${reason}`;
      errors.set(key, (errors.get(key) ?? 0) + 1);
      throw error;
    } finally {
      const values = durations.get(name) ?? [];
      values.push(performance.now() - startTime);
      durations.set(name, values);
    }
  }

  const readReport = (target: ReportTarget) => measure('teacherCsv', async () => {
    const response = await fetch(origin + target.path, { headers: { ...stagingHeaders, cookie: teacher.header }, redirect: 'manual', signal: AbortSignal.timeout(12_000) });
    const body = await response.text();
    if (!response.ok || !body.includes('teacher-self-study-v1')) throw new StepError('unexpected-csv');
    const rows = body.split('\r\n');
    const labels = kk.teacher.exportLabels;
    const readCount = (label: string) => {
      const prefix = `"${label}",`;
      const value = rows.find((row) => row.startsWith(prefix))?.slice(prefix.length).match(/^"(\d+)"$/)?.[1];
      if (value === undefined) throw new StepError('missing-csv-count');
      return Number(value);
    };
    if (readCount(labels.pupils) !== target.pupils) throw new StepError('incorrect-csv-roster');
    return readCount(labels.active);
  }).catch(() => null);
  let pendingReport: Promise<unknown> = Promise.resolve();
  let nextReport = 0;
  const timer = setInterval(() => {
    const target = reports[nextReport++ % reports.length];
    pendingReport = pendingReport.then(() => readReport(target));
  }, 7_000);
  try {
    await Promise.all(students.map(async (student, index) => {
      await delay(Math.floor(index * windowSeconds * 1000 / students.length));
      const openPractice = async () => {
        await measure('page', async () => {
          const response = await fetch(origin + path, { headers: { ...stagingHeaders, cookie: student.header }, redirect: 'manual', signal: AbortSignal.timeout(18_000) });
          if (!response.ok) throw new StepError(`http-${response.status}`);
          await response.text();
        });
        const input: StartInput = { operationId: randomUUID(), locale: 'kk', mode: 'practice', topicSlug: slug };
        const { sessions: [session] } = await measure('issue', () => callAction(path, student, start, input, startedSchema));
        sessionIds.add(session.id);
        await measure('activeState', async () => {
          const active = await callAction(path, student, state, session.id, activeSchema);
          if (active.session.id !== session.id) throw new StepError('unexpected-session');
        });
        return session;
      };
      const session = await openPractice().catch(() => null).finally(() => {
        if (--pendingStarts === 0) releaseStarts();
      });
      if (!session) return;
      active++;
      peakActive = Math.max(active, peakActive);
      try {
        if (concurrent) {
          await allStarted;
          await delay(15_000 + Math.floor(index * windowSeconds * 1000 / students.length));
        } else {
          await delay(2800 + (index % 9) * 250);
        }
        const answer: SubmitInput = { operationId: randomUUID(), sessionId: session.id, answers: [{ itemId: session.items[0].id, answer: 'A', timeSpentMs: 3000 }] };
        const submitAnswer = async () => {
          const receipt = await callAction(path, student, submit, answer, receiptSchema);
          if (receipt.sessionId !== session.id) throw new StepError('unexpected-receipt');
        };
        await measure('submit', submitAnswer);
        confirmedByClass[Math.floor(index / classSize)]++;
        if (index % 20 === 0) await measure('retrySameSubmit', submitAnswer);
        await measure('review', async () => {
          const result = await callAction(path, student, review, session.id, reviewSchema);
          if (result.receipt.sessionId !== session.id) throw new StepError('unexpected-review');
        });
        reviewed++;
      } catch { /* The failing step already recorded the aggregate error. */ }
      finally { active--; }
    }));
  } finally {
    clearInterval(timer);
    await pendingReport;
  }
  const confirmed = confirmedByClass.reduce((total, count) => total + count, 0);
  const reportedByClass: (number | null)[] = [];
  for (const target of reports) reportedByClass.push(await readReport(target));
  const reportedActive = reportedByClass.reduce<number>((total, count) => total + (count ?? 0), 0);
  const matchedReports = reportedByClass.filter((count, index) => count === confirmedByClass[index]).length;
  const storedAttempts = await db.scalar<number>('SELECT count(*)::int FROM public.attempts WHERE session_id = ANY($1::uuid[])', [[...sessionIds]]);
  const distinctAttempts = await db.scalar<number>('SELECT count(DISTINCT session_id)::int FROM public.attempts WHERE session_id = ANY($1::uuid[])', [[...sessionIds]]);
  const p95Ms = Object.fromEntries([...durations].map(([name, times]) => {
    times.sort((a, b) => a - b);
    return [name, Math.round(times[Math.ceil(times.length * 0.95) - 1])];
  }));
  const minCompleted = Math.ceil(students.length * 0.99);
  const passed = reviewed >= minCompleted && (!concurrent || peakActive === students.length) && confirmed === storedAttempts &&
    storedAttempts === distinctAttempts && matchedReports === reports.length &&
    ![...errors.keys()].some((key) => key.startsWith('teacherCsv:'));
  console.log(JSON.stringify({ count: students.length, enrolled, windowSeconds, peakActive, confirmed, reviewed, storedAttempts,
    classes: reports.length, matchedReports, reportedActive, duplicateAttempts: storedAttempts - distinctAttempts,
    errors: Object.fromEntries(errors), p95Ms, passed }));
  return passed;
}

async function main() {
  if (hosted && !/^https:\/\/alemprep-staging(?:-[a-z0-9-]+)?\.vercel\.app$/.test(origin)) {
    throw new StepError('dedicated-staging-origin-required');
  }
  if (!hosted && (process.env.APP_ENV !== 'local' || process.env.NEXT_PUBLIC_SUPABASE_URL !== api || !/^3[0-9]{3}$/.test(port))) {
    throw new StepError('loopback-only');
  }
  if (![10, 100, 500, 1000].includes(cohort) || !['paced', 'burst', 'concurrent'].includes(scenario)) throw new StepError('unsupported-scenario');
  if (enrolled !== cohort && enrolled !== 10_000) throw new StepError('unsupported-enrollment');
  const defaultWindow = (scenario === 'burst' ? burstWindows : pacedWindows)[cohort as keyof typeof pacedWindows];
  const seconds = Number(process.env.PILOT_LOAD_WINDOW_SECONDS ?? defaultWindow);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 120) throw new StepError('unsupported-launch-window');
  const login = await fetch(`${origin}/kk/login`, { headers: stagingHeaders, redirect: 'manual', signal: AbortSignal.timeout(12_000) });
  if (!login.ok) throw new StepError(`pilot-app-http-${login.status}`);
  await login.body?.cancel();
  const status = hosted ? {
    API_URL: api, ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
    SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY ?? '', DB_URL: process.env.PILOT_STAGING_DB_URL ?? '',
  } : JSON.parse(execFileSync('./node_modules/.bin/supabase', ['status', '--output', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  if (status.API_URL !== api || typeof status.ANON_KEY !== 'string') throw new StepError('pilot-auth-unavailable');

  const db = hosted ? await createHostedPilotDbHarness(status, process.env.PILOT_STAGING_REF ?? '') : await createDbHarness();
  let cleanBackground: (() => Promise<void>) | undefined;
  try {
    const school = await seedPilotSchoolPair(db);
    const slug = `school-load-${randomUUID()}`;
    const path = `/kk/practice/topic/${slug}`;
    await seedTopic(db, slug);
    await db.execute("UPDATE public.profiles SET second_subject = 'physics' WHERE id = $1", [school.studentA.id]);
    const teacher = await browserSession(school.teacherA, status.ANON_KEY);
    const actions = await probePractice(path, await browserSession(school.studentA, status.ANON_KEY));
    const students: BrowserSession[] = [];
    const batchSize = hosted ? 3 : 12;
    for (let offset = 0; offset < cohort; offset += batchSize) {
      const batchStarted = performance.now();
      const amount = Math.min(cohort - offset, batchSize);
      const results = await Promise.allSettled(Array.from({ length: amount }, async () => browserSession(await db.actor('school-load'), status.ANON_KEY)));
      for (const result of results) {
        if (result.status === 'rejected') {
          const rateLimited = result.reason instanceof Error && /rate.?limit|too many/i.test(result.reason.message);
          throw new StepError(rateLimited ? 'synthetic-auth-rate-limited' : 'synthetic-pupil-provisioning');
        }
        students.push(result.value);
      }
      if (hosted && offset + amount < cohort) await delay(Math.max(0, 1_000 - (performance.now() - batchStarted)));
    }
    await db.execute("UPDATE public.profiles SET second_subject = 'physics', full_name = 'Synthetic pupil' WHERE id = ANY($1::uuid[])", [students.map(({ id }) => id)]);
    const reports = await seedClasses(db, school, students);
    if (enrolled > cohort) cleanBackground = await seedBackgroundEnrollment(db, enrolled - cohort);

    console.log(JSON.stringify({ prepared: students.length, enrolled, scenario, windowSeconds: seconds }));
    if (!await runStage(db, students, seconds, slug, path, actions, teacher, reports)) process.exitCode = 2;
  } finally {
    try {
      await cleanBackground?.();
    } catch (error) {
      console.error(`Background enrollment cleanup failed (${setupErrorCode(error)}).`);
      process.exitCode = 1;
    }
    try {
      await db.close();
    } catch (error) {
      console.error(`Pilot fixture cleanup failed (${setupErrorCode(error)}).`);
      process.exitCode = 1;
    }
  }
}

main().catch((error: unknown) => {
  console.error(`Pilot load could not finish (${setupErrorCode(error)}).`);
  process.exitCode = 1;
});
