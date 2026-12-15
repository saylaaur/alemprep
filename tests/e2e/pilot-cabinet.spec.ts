import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createDbHarness, type DbHarness } from '../db/helpers';
import { seedPilotSchoolPair } from '../fixtures/pilot-school';
import { loginAs } from './helpers';

let db: DbHarness;
test.beforeEach(async () => { db = await createDbHarness(); });
test.afterEach(async () => { await db?.close(); });

async function seedOnboardingMathTopic(locale: 'ru' | 'kk', first = false) {
  const slug = `invite-practice-${crypto.randomUUID()}`;
  const body = {
    stem: locale === 'kk' ? 'Сыныптың алғашқы тапсырмасы' : 'Первая задача подготовки',
    options: [{ id: 'A', content: '4' }, { id: 'B', content: '5' }],
  };
  const version = await db.scalar<string>(`WITH topic AS (
    INSERT INTO public.topics(subject_id,slug,name_ru,name_kk,sort_order)
    SELECT s.id,$1,'Первая тема','Алғашқы тақырып',
      CASE WHEN $5::boolean THEN (
        SELECT LEAST(COALESCE(min(sort_order),0),0)-1 FROM public.topics WHERE subject_id=s.id
      ) ELSE 0 END
    FROM public.subjects s WHERE s.slug='math' RETURNING id
  ), source AS (
    INSERT INTO public.questions(topic_id,language,type,body,is_published)
    SELECT id,$4,'single',$2,true FROM topic RETURNING id
  ) INSERT INTO public.question_versions(question_id,family_id,revision,locale,type,public_body,grading_body,explanation,content_hash)
  SELECT id,gen_random_uuid(),1,$4,'single',$3,$2,'{"blocks":[{"type":"text","value":"2+2=4"}]}',$1 FROM source
  RETURNING id`, [slug, JSON.stringify({ ...body, correct: 'A' }), JSON.stringify(body), locale, first]);
  await db.execute("INSERT INTO public.question_publications(question_version_id,status) VALUES ($1,'approved')", [version]);
  return { slug, stem: body.stem };
}

test('new app routes redirect signed-out visitors to login', async ({ page }) => {
  for (const route of ['/ru/teacher', '/ru/join-class', '/kk/visualization']) {
    await page.goto(route);
    await expect(page).toHaveURL(/\/(ru|kk)\/login/);
  }
});

test('teacher creates invite, pupil joins, roster refreshes and foreign class stays hidden', async ({ page }) => {
  const school = await seedPilotSchoolPair(db);
  await loginAs(page, school.teacherA);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/ru/dashboard');
  await page.getByRole('link', { name: 'Кабинет учителя', exact: true }).click();
  await expect(page).toHaveURL(/\/ru\/teacher$/);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.getByRole('heading', { name: 'Кабинет учителя' })).toBeVisible();
  await page.getByRole('link', { name: /Synthetic RU A/ }).click();
  await expect(page.getByRole('heading', { name: 'Synthetic RU A' })).toBeVisible();
  await page.getByRole('button', { name: 'Создать новый код' }).click();
  const code = page.getByLabel('Код приглашения');
  await expect(code).not.toHaveValue('');
  const token = await code.inputValue();
  const link = await page.getByLabel('Ссылка для учеников').inputValue();
  expect(link).toBe(`http://127.0.0.1:3001/ru/join?code=${token}`);
  await page.goto(`/ru/teacher/groups/${school.groupB}`);
  await expect(page.getByRole('heading', { name: 'Synthetic RU B' })).toHaveCount(0);

  const pupil = await db.actor('cabinet-joiner');
  await loginAs(page, pupil);
  await page.goto(link);
  await expect(page).toHaveURL(link);
  await expect(page.getByLabel('Код приглашения')).toHaveValue(token);
  await page.getByRole('button', { name: 'Вступить', exact: true }).click();
  await expect(page.getByText('Вы вступили в класс. Можно начинать подготовку.')).toBeVisible();
  await page.reload();
  await loginAs(page, school.teacherA);
  await page.goto(`/ru/teacher/groups/${school.groupA}`);
  await expect(page.locator('tbody tr')).toHaveCount(2);
});

test('a student can retry when the join succeeds but its response is lost', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const school = await seedPilotSchoolPair(db);
  const pupil = await db.actor('join-response-lost');
  await db.execute("UPDATE public.profiles SET full_name='Pupil with a retried join' WHERE id=$1", [pupil.id]);
  const { slug, stem } = await seedOnboardingMathTopic('kk');
  const invite = await db.rpc(school.teacherA, 'pilot_create_group_invite_v1', {
    operation_id: crypto.randomUUID(), group_id: school.groupA, expires_in_hours: 72, max_uses: 1,
  });
  expect(invite.status).toBe(200);
  const { token, inviteId } = invite.data as { token: string; inviteId: string };
  expect(token).toMatch(/^[A-Za-z0-9_-]{22,128}$/);

  await loginAs(page, pupil);
  await page.goto(`/kk/join?code=${token}&topic=${slug}`);
  const submissions: (string | null)[] = [];
  await page.route((url) => url.pathname === '/kk/join', async (route) => {
    const request = route.request();
    if (request.method() !== 'POST') return route.continue();
    submissions.push(request.postData());
    if (submissions.length > 1) return route.continue();
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    await route.abort();
  });

  await page.getByRole('button', { name: 'Қосылу', exact: true }).click();
  await expect(page.getByText('Қосылғаныңыз туралы растау келмеді.', { exact: false })).toBeVisible();
  await expect(page.getByLabel('Шақыру коды')).toHaveValue(token);
  const uses = () => db.scalar<number>('SELECT uses FROM public.group_invites WHERE id = $1', [inviteId]);
  expect(await uses()).toBe(1);

  await page.getByRole('button', { name: 'Қайталау', exact: true }).click();
  const practiceLink = page.getByRole('link', { name: 'Тақырыпты ашу', exact: true });
  await expect(practiceLink).toHaveAttribute('href', `/kk/onboarding?classTopic=${slug}`);
  expect(submissions).toHaveLength(2);
  expect(submissions[0]).toContain('operationId');
  expect(submissions[1]).toBe(submissions[0]);
  expect(await uses()).toBe(1);
  expect(await db.scalar<number>(`SELECT count(*)::int
    FROM public.group_memberships gm JOIN public.school_memberships sm ON sm.id = gm.school_membership_id
    WHERE gm.group_id = $1 AND sm.user_id = $2`, [school.groupA, pupil.id])).toBe(1);

  if (process.env.LEARNING_V1_ENABLED !== 'true') return;
  await practiceLink.click();
  await page.getByRole('button', { name: 'Есеп шығаруды бастау', exact: true }).click();
  await expect(page).toHaveURL(`/kk/practice/topic/${slug}`);
  await expect(page.getByText(stem, { exact: true })).toBeVisible();
  await page.getByRole('radio', { name: 'A 4', exact: true }).click();
  await page.getByRole('button', { name: 'Тексеру', exact: true }).click();
  await expect(page.getByTestId('learning-score')).toHaveText('1 / 1');
  await page.reload();
  await expect(page.getByTestId('learning-score')).toHaveText('1 / 1');
  expect(await db.scalar('SELECT count(*)::int FROM public.attempts WHERE user_id=$1 AND integrity_version=1', [pupil.id])).toBe(1);

  await loginAs(page, school.teacherA);
  await page.goto(`/kk/teacher/groups/${school.groupA}`);
  const row = page.getByRole('row').filter({
    has: page.getByRole('rowheader', { name: 'Pupil with a retried join', exact: true }),
  });
  await expect(row.getByRole('cell').nth(0)).toHaveText('1');
});

test('a classroom invite carries the first Kazakh topic through login and onboarding', async ({ page }) => {
  test.skip(process.env.LEARNING_V1_ENABLED !== 'true', 'requires trusted practice');
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const school = await seedPilotSchoolPair(db);
  const pupil = await db.actor('invite-first-topic');
  await db.execute("UPDATE public.profiles SET full_name='Invite practice pupil' WHERE id=$1", [pupil.id]);
  const { slug, stem } = await seedOnboardingMathTopic('kk');
  await seedOnboardingMathTopic('kk', true);
  await expect.poll(async () => {
    const { data } = await db.rpc(school.teacherA, 'pilot_teacher_dashboard_v1', { target_group_id: school.groupA });
    return (data as { group?: { id?: string } } | null)?.group?.id;
  }).toBe(school.groupA);

  await loginAs(page, school.teacherA);
  await page.goto(`/kk/teacher/groups/${school.groupA}`);
  await expect(page.getByRole('heading', { name: 'Synthetic RU A' })).toBeVisible();
  await page.getByLabel('Алғашқы сабақтың тақырыбы').selectOption(slug);
  await page.getByRole('button', { name: 'Жаңа код жасау', exact: true }).click();
  const link = page.getByLabel('Оқушыларға арналған сілтеме');
  await expect(link).toHaveValue(/topic=invite-practice-/);
  const invite = new URL(await link.inputValue());
  expect(invite.pathname).toBe('/kk/join');
  expect(invite.searchParams.get('topic')).toBe(slug);

  await page.context().clearCookies();
  await page.goto(invite.href);
  const login = new URL(page.url());
  expect(login.pathname).toBe('/kk/login');
  const returnTo = login.searchParams.get('next');
  expect(returnTo).toBe(invite.pathname + invite.search);
  await loginAs(page, pupil);
  await page.goto(invite.href);
  await page.getByRole('button', { name: 'Қосылу', exact: true }).click();
  await page.getByRole('link', { name: 'Тақырыпты ашу', exact: true }).click();
  await expect(page).toHaveURL(`/kk/onboarding?classTopic=${slug}`);
  await page.getByRole('button', { name: 'Есеп шығаруды бастау', exact: true }).click();
  await expect(page).toHaveURL(`/kk/practice/topic/${slug}`);
  await expect(page.getByText(stem)).toBeVisible();
  await page.getByRole('radio', { name: 'A 4', exact: true }).click();
  await page.getByRole('button', { name: 'Тексеру', exact: true }).click();
  await expect(page.getByTestId('learning-score')).toHaveText('1 / 1');

  await page.goto('/kk/onboarding?classTopic=missing-class-practice-topic');
  await expect(page).toHaveURL('/kk/subjects');
  await loginAs(page, school.teacherA);
  await page.goto(`/kk/teacher/groups/${school.groupA}`);
  const row = page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Invite practice pupil', exact: true }) });
  await expect(row.getByRole('cell').nth(0)).toHaveText('1');
  await expect(row.getByRole('cell').nth(2)).toHaveText('1 / 1');
});

test('a new learner can choose a subject and solve a task without filling in the study plan', async ({ page }) => {
  test.skip(process.env.LEARNING_V1_ENABLED !== 'true', 'requires trusted practice');
  test.setTimeout(120_000);
  const pupil = await db.actor('quick-onboarding');
  const { slug, stem } = await seedOnboardingMathTopic('ru', true);
  await loginAs(page, pupil);
  const { promise: scriptsReady, resolve: releaseScripts } = Promise.withResolvers<void>();
  await page.route('**/_next/static/**/*.js', async (route) => {
    await scriptsReady;
    await route.continue();
  });

  const startButton = page.getByRole('button', { name: 'Начать решать', exact: true });
  const subjectButton = page.getByRole('button', { name: /Математика \+ Информатика/ });
  try {
    await page.goto('/ru/dashboard', { waitUntil: 'commit' });
    await expect(page).toHaveURL('/ru/onboarding');
    await expect(subjectButton).toBeDisabled();
    await expect(startButton).toBeDisabled();
  } finally {
    releaseScripts();
  }

  await page.getByRole('button', { name: 'Настроить план', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Когда у тебя ЕНТ?' })).toBeVisible();
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await subjectButton.click();
  await startButton.click();
  await expect(page).toHaveURL(`/ru/practice/topic/${slug}`);
  await expect(page.getByText(stem, { exact: true })).toBeVisible();
  await page.getByRole('radio', { name: 'A 4', exact: true }).click();
  await page.getByRole('button', { name: 'Проверить', exact: true }).click();
  await expect(page.getByTestId('learning-score')).toHaveText('1 / 1');
  await page.reload();
  await expect(page.getByTestId('learning-score')).toHaveText('1 / 1');

  expect(await db.scalar('SELECT second_subject FROM public.profiles WHERE id=$1', [pupil.id])).toBe('informatics');
  expect(await db.scalar('SELECT exam_date IS NULL AND target_score IS NULL FROM public.profiles WHERE id=$1', [pupil.id])).toBe(true);
  expect(await db.scalar('SELECT count(*)::int FROM public.attempts WHERE user_id=$1 AND integrity_version=1', [pupil.id])).toBe(1);
});

test('accepted self-study answer survives reload and appears once in the teacher report', async ({ page }) => {
  test.skip(process.env.LEARNING_V1_ENABLED !== 'true', 'requires a dedicated trusted server');
  const school = await seedPilotSchoolPair(db);
  await db.execute("UPDATE public.profiles SET second_subject='physics', full_name='E2E pupil' WHERE id=$1", [school.studentA.id]);
  const slug = `cabinet-report-${crypto.randomUUID()}`;
  const questionId = await db.scalar<string>(`WITH subject AS (
    INSERT INTO public.subjects(slug,name_ru,name_kk,is_active) VALUES($1,'Test','Test',true) RETURNING id
  ), topic AS (
    INSERT INTO public.topics(subject_id,slug,name_ru,name_kk) SELECT id,$1,'Test','Test' FROM subject RETURNING id
  ) INSERT INTO public.questions(topic_id,language,type,body,explanation,is_published)
    SELECT id,'ru','single','{"stem":"TEACHER_REPORT_PUBLIC","options":[{"id":"A","content":"4"},{"id":"B","content":"5"}],"correct":"A"}',
    '{"blocks":[{"value":"2+2=4"}]}',true FROM topic RETURNING id`, [slug]);
  const snapshot=JSON.parse(await db.scalar<string>('SELECT public.content_source_snapshot_v1($1)::text',[questionId]));
  const imported=await db.rpc('service','content_import_reviewed_v1',{batch_id:crypto.randomUUID(),batch_hash:'b'.repeat(64),locale:'ru',
    entries:[{sourceId:questionId,sourceHash:'a'.repeat(64),sourceSnapshot:snapshot}]});
  expect(imported.status,JSON.stringify(imported.data)).toBe(200);
  const version=(imported.data as {versions:{versionId:string;contentHash:string}[]}).versions[0];
  const accepted=await db.rpc('service','content_accept_version_v1',{version_id:version.versionId,content_hash:version.contentHash,
    math_review_ref:'synthetic:e2e-math',language_review_ref:'synthetic:e2e-language',source_rights_ref:'synthetic:e2e-rights'});
  expect(accepted.status,JSON.stringify(accepted.data)).toBe(200);

  await loginAs(page, school.studentA);
  await page.goto('/ru/subjects/'+slug);
  await expect(page.locator('a[href="/ru/practice/topic/'+slug+'"]')).toHaveCount(1);
  await page.goto(`/ru/practice/topic/${slug}`);
  await expect(page.getByText('TEACHER_REPORT_PUBLIC')).toBeVisible();
  await page.getByRole('radio', { name: 'A 4', exact: true }).click();
  await page.getByRole('button', { name: 'Проверить', exact: true }).click();
  await expect(page.getByTestId('learning-score')).toHaveText('1 / 1');
  await page.reload();
  await expect(page.getByTestId('learning-score')).toHaveText('1 / 1');

  await loginAs(page, school.teacherA);
  await page.goto(`/ru/teacher/groups/${school.groupA}`);
  const row = page.locator('tbody tr').filter({ has: page.getByRole('rowheader', { name: 'E2E pupil', exact: true }) });
  for (let reload = 0; reload < 2; reload++) {
    await expect(row.getByRole('cell').nth(0)).toHaveText('1');
    await expect(row.getByRole('cell').nth(1)).toHaveText('1');
    await expect(row.getByRole('cell').nth(2)).toHaveText('1 / 1');
    if (reload === 0) await page.reload();
  }
  expect(await db.scalar<number>('SELECT count(*)::int FROM public.attempts WHERE user_id=$1 AND integrity_version=1', [school.studentA.id])).toBe(1);
  const downloadStarted = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Скачать отчёт (CSV)' }).click();
  const download = await downloadStarted;
  expect(await download.failure()).toBeNull();
  const file = await download.path();
  expect(file).not.toBeNull();
  const csv = await readFile(file!, 'utf8');
  expect(csv).toContain('teacher-self-study-v1');
  expect(csv).toContain('"E2E pupil","1","1","1","1"');
  expect(csv).not.toContain('given_answer');
  const foreign = await page.request.get(`/ru/teacher/groups/${school.groupB}/export`);
  expect(foreign.status()).toBe(404);
  const kk = await page.request.get(`/kk/teacher/groups/${school.groupA}/export`);
  expect(kk.status()).toBe(200);
  expect(await kk.text()).toContain('Оқушы');
  await loginAs(page, school.studentA);
  expect((await page.request.get(`/ru/teacher/groups/${school.groupA}/export`)).status()).toBe(404);
  await loginAs(page, school.teacherA);
  await db.execute('UPDATE public.group_teachers SET ended_at=now() WHERE group_id=$1', [school.groupA]);
  expect((await page.request.get(`/ru/teacher/groups/${school.groupA}/export`)).status()).toBe(404);

});

test('Kazakh graph tool works offline: sliders, presets and typing on a small screen', async ({ page }) => {
  const pupil = await db.actor('graph-pupil');
  await db.execute("UPDATE public.profiles SET second_subject='physics' WHERE id=$1", [pupil.id]);
  await loginAs(page, pupil);
  await page.setViewportSize({ width: 390, height: 844 });
  const desmosRequests: string[] = [];
  page.on('request', (request) => { if (request.url().includes('desmos.com')) desmosRequests.push(request.url()); });
  await page.goto('/kk/visualization');
  await expect(page.getByRole('heading', { name: 'Графиктерді зерттейік' })).toBeVisible();
  const graph = page.getByRole('img', { name: /^График: / });
  await expect(graph).toBeVisible();
  const slider = page.getByRole('slider', { name: 'a параметрі' });
  await expect(slider).toHaveValue('1');
  await slider.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(slider).toHaveValue('0.5');
  await expect(page.getByRole('group', { name: 'Негізгі нүктелер' }).or(page.getByRole('list', { name: 'Негізгі нүктелер' }))).toBeVisible();
  await page.getByRole('button', { name: 'Сызықтық', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '1-функция' })).toHaveValue('a x + b');
  await page.getByRole('textbox', { name: '1-функция' }).fill('x^2-20x+96');
  await expect(graph).toHaveAttribute('aria-label', /x\^\{?2/);
  // The view refits to the typed function, so both zeros are listed as key points.
  await expect(page.getByRole('button', { name: /Функцияның нөлі \(8; 0\)/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Функцияның нөлі \(12; 0\)/ })).toBeVisible();
  expect(desmosRequests).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('graph-mobile.png'), fullPage: true, animations: 'disabled' });
});

test('optional Desmos failure leaves local controls usable; retry and close clean up', async ({ page }) => {
  test.skip(process.env.DESMOS_ENABLED !== 'true', 'requires local test SDK configuration');
  const pupil = await db.actor('graph-sdk-pupil');
  await db.execute("UPDATE public.profiles SET second_subject='physics' WHERE id=$1", [pupil.id]);
  await loginAs(page, pupil);
  let calls = 0;
  await page.route('https://www.desmos.com/api/v1.12/calculator.js?*', async (route) => {
    calls++;
    if (calls === 1) { await route.abort(); return; }
    await route.fulfill({ contentType: 'application/javascript', body: `window.Desmos={GraphingCalculator:(el)=>({setExpression:({latex})=>{el.textContent=latex},setMathBounds:()=>{},resize:()=>{},destroy:()=>{document.body.dataset.desmosDestroyed='yes'}})};` });
  });
  await page.goto('/ru/visualization');
  expect(calls).toBe(0);
  await page.getByRole('button', { name: 'Открыть Desmos' }).click();
  await expect(page.getByText('Desmos не загрузился. Продолжайте пользоваться графиком выше.')).toBeVisible();
  const slider = page.getByRole('slider', { name: 'Параметр a', exact: true });
  await slider.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(slider).toHaveValue('0.5');
  await expect(page.getByRole('button', { name: 'Минимум (2; −5)', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Повторить', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Desmos' })).toHaveText('y=0{,}5 x^{2} + -2 x + -3');
  expect(calls).toBe(2);
  await page.getByRole('button', { name: 'Закрыть Desmos' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-desmos-destroyed', 'yes');
});
