import { randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { seedTutorBoardLesson } from '../fixtures/tutor-board';
import { seedTutorHomeworkTopic } from '../fixtures/tutor-homework';
import { createTutorTestHarness } from './tutor-test-harness';

type TelegramMessage = {
  chat_id: number;
  text: string;
  status: number;
  reply_markup: { inline_keyboard: [[{ text: string; url: string }]] };
};

test('scheduled Telegram messages reach linked pupils and open protected lessons and homework', async ({ browser, request }) => {
  const capture = process.env.TUTOR_TELEGRAM_FIXTURE_LOG;
  test.skip(process.env.APP_ENV !== 'pilot-staging' || !capture, 'Hosted synthetic Telegram test only');
  const { db, login } = await createTutorTestHarness();
  try {
    expect(await db.scalar('SELECT count(*)::int FROM public.telegram_links')).toBe(0);
    const { tutor, operator, pupil, groupId, lessonId } = await seedTutorBoardLesson(db);
    const [ru, unlinked] = await Promise.all([db.actor('telegram-ru'), db.actor('telegram-unlinked')]);
    for (const student of [ru, unlinked]) {
      expect((await db.rpc(operator, 'tutor_record_payment_v1', {
        target_group: groupId, student_email: student.email, reference: randomUUID(), days: 30,
      })).status).toBe(200);
    }
    await db.execute("UPDATE public.profiles SET locale = 'kk' WHERE id = $1", [pupil.id]);
    await db.execute("UPDATE public.profiles SET locale = 'ru', second_subject = 'physics' WHERE id = $1", [ru.id]);
    const chatRu = randomInt(110_000_000, 190_000_000);
    const chatKk = randomInt(210_000_000, 290_000_000);
    await db.execute('INSERT INTO public.telegram_links(user_id, chat_id) VALUES ($1, $2), ($3, $4)',
      [ru.id, chatRu, pupil.id, chatKk]);

    const path = '/api/cron/tutor-telegram';
    const tick = async () => {
      const response = await request.post(path, { headers: { authorization: 'Bearer tutor-synthetic-scheduler-only' } });
      expect(response.status()).toBe(200);
      return response.json() as Promise<{ sent: number; retry: number }>;
    };
    const messages = (): TelegramMessage[] => readFileSync(capture!, 'utf8').trim().split('\n')
      .filter(Boolean).map((line) => JSON.parse(line) as TelegramMessage);
    const button = (message: TelegramMessage) => message.reply_markup.inline_keyboard[0][0];
    expect((await request.post(path)).status()).toBe(401);
    expect([401, 403, 404]).toContain((await db.rpc(ru, 'tutor_claim_telegram_deliveries_v1', {})).status);
    const first = await Promise.all([tick(), tick()]);
    expect(first.reduce((count, result) => count + result.sent, 0)).toBe(2);
    expect(messages()).toHaveLength(2);
    const lesson = messages().find((message) => message.chat_id === chatKk)!;
    expect(lesson.text).toContain('Сабақ жақында басталады');
    expect(button(lesson)).toEqual({
      text: 'Сабаққа қосылу', url: `http://127.0.0.1:3001/kk/tutoring/lessons/${lessonId}/meet`,
    });

    const topic = await seedTutorHomeworkTopic(db, true);
    const workId = randomUUID();
    const published = await db.rpc(tutor, 'tutor_publish_homework_v1', {
      work_id: workId, target_group: groupId, topic, work_title: 'Synthetic Telegram <homework>',
      question_limit: 1, work_due_at: new Date(Date.now() + 3_600_000).toISOString(),
    });
    expect(published.status).toBe(200);
    expect(await tick()).toMatchObject({ sent: 1, retry: 1 });
    expect(await db.scalar('SELECT retry_at > now() + interval \'60 seconds\' FROM tutor_private.telegram_deliveries WHERE student_id = $1 AND kind = \'newHomework\'',
      [pupil.id])).toBe(true);
    expect(await tick()).toMatchObject({ sent: 0, retry: 0 });
    await db.execute("UPDATE tutor_private.telegram_deliveries SET retry_at = now() - interval '1 second' WHERE student_id = $1 AND kind = 'newHomework'", [pupil.id]);
    expect(await tick()).toMatchObject({ sent: 1, retry: 0 });
    const work = messages().find((message) => message.chat_id === chatRu && message.text.includes('Новая домашняя работа'))!;
    expect(work.text).toContain('Synthetic Telegram &lt;homework&gt;');

    const signIn = await request.get(button(work).url, { maxRedirects: 0 });
    expect(signIn.status()).toBe(307);
    const loginUrl = new URL(signIn.headers().location, button(work).url);
    expect(loginUrl.pathname).toBe('/ru/login');
    expect(loginUrl.searchParams.get('next')).toBe(`/ru/tutoring/homework/${workId}`);
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await login(page, ru);
      await page.goto(button(work).url);
      await expect(page.getByRole('heading', { name: 'Synthetic Telegram <homework>' })).toBeVisible();
      await page.getByRole('radio', { name: 'A 4' }).click();
      await page.getByRole('button', { name: 'Сдать домашку' }).click();
      await expect(page.getByRole('status')).toContainText('Работа сдана');
      await login(page, pupil);
      const meet = await page.request.get(button(lesson).url, { maxRedirects: 0 });
      expect(meet.status()).toBe(303);
      expect(meet.headers().location).toBe('https://meet.google.com/abc-defg-hij');
    } finally {
      await context.close();
    }

    await db.execute("UPDATE public.tutor_homework SET created_at = now() - interval '16 minutes' WHERE id = $1", [workId]);
    expect(await tick()).toMatchObject({ sent: 1, retry: 0 });
    expect(await tick()).toMatchObject({ sent: 0, retry: 0 });
    const captured = messages();
    expect(captured).toHaveLength(6);
    const deadline = captured.at(-1)!;
    expect(deadline.chat_id).toBe(chatKk);
    expect(deadline.text).toContain('Тапсыру мерзімі жақындады');
    expect(button(deadline).url).toBe(`http://127.0.0.1:3001/kk/tutoring/homework/${workId}`);

    const cancelled = await db.rpc(tutor, 'tutor_schedule_lesson_v1', {
      target_group: groupId, lesson_title: 'Synthetic cancelled before delivery',
      lesson_start: new Date(Date.now() + 240_000).toISOString(), duration_minutes: 30,
      lesson_meet_url: 'https://meet.google.com/abc-defg-hij',
    });
    expect(cancelled.status).toBe(200);
    const pending = await db.rpc('service', 'tutor_claim_telegram_deliveries_v1', {});
    expect(pending.data).toHaveLength(2);
    expect((await db.rpc(tutor, 'tutor_cancel_lesson_v1', { target_lesson: cancelled.data })).status).toBe(204);
    const invalidated = await db.rpc('service', 'tutor_confirm_telegram_claims_v1', {
      target_claims: (pending.data as { claimId: string }[]).map(({ claimId }) => claimId),
    });
    expect(invalidated.data).toEqual([]);
  } finally {
    await db.close();
  }
});
