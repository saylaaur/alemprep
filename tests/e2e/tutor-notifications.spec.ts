import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { seedTutorBoardLesson } from '../fixtures/tutor-board';
import { seedTutorHomeworkTopic } from '../fixtures/tutor-homework';
import { createTutorTestHarness } from './tutor-test-harness';

test('learner opens homework and Meet from live RU and KK tutoring notices', async ({ browser }) => {
  test.skip(process.env.TUTOR_PILOT_ENABLED !== 'true', 'Tutor pilot disabled');
  const { db, login, hosted } = await createTutorTestHarness();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const { tutor, pupil, groupId, lessonId, lessonTitle } = await seedTutorBoardLesson(db);
    await db.execute("UPDATE public.tutor_lessons SET starts_at = now() + interval '30 minutes', ends_at = now() + interval '75 minutes' WHERE id = $1", [lessonId]);
    const topic = await seedTutorHomeworkTopic(db, hosted);
    const newTitle = 'Synthetic new homework';
    const dueTitle = 'Synthetic homework deadline';
    const dueWorkId = randomUUID();
    for (const [work_id, work_title] of [[randomUUID(), newTitle], [dueWorkId, dueTitle]]) {
      const published = await db.rpc(tutor, 'tutor_publish_homework_v1', {
        work_id, target_group: groupId, topic, work_title, question_limit: 1,
        work_due_at: new Date(Date.now() + 3_600_000).toISOString(),
      });
      expect(published.status).toBe(200);
    }
    await db.execute("UPDATE public.tutor_homework SET created_at = now() - interval '1 hour' WHERE id = $1", [dueWorkId]);

    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    expect((await page.request.get('/api/tutoring/notifications')).status()).toBe(401);
    await login(page, pupil);
    await page.goto('/ru/tutoring');
    const ru = page.getByRole('region', { name: 'Уведомления' });
    const homework = ru.getByRole('listitem').filter({ hasText: newTitle });
    await expect(homework).toContainText('Новая домашняя работа');
    await expect(ru.getByRole('listitem').filter({ hasText: dueTitle })).toContainText('Скоро срок сдачи');
    await expect(ru.getByText(lessonTitle)).toHaveCount(0);
    await homework.getByRole('link', { name: 'Открыть задание' }).click();
    await expect(page.getByRole('heading', { name: newTitle })).toBeVisible();
    await page.getByRole('radio', { name: 'A 4' }).click();
    await page.getByRole('button', { name: 'Сдать домашку' }).click();
    await expect(page.getByRole('status')).toContainText('Работа сдана');

    await page.goto('/kk/tutoring');
    const kk = page.getByRole('region', { name: 'Хабарландырулар' });
    await expect(kk.getByText('Тапсыру мерзімі жақындады')).toBeVisible();
    await expect(kk.getByText(newTitle)).toHaveCount(0);
    await db.execute("UPDATE public.tutor_lessons SET starts_at = now() + interval '8 minutes', ends_at = now() + interval '55 minutes' WHERE id = $1", [lessonId]);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    const lesson = kk.getByRole('listitem').filter({ hasText: lessonTitle });
    await expect(lesson).toContainText('Сабақ туралы еске салу');
    const meet = await lesson.getByRole('link', { name: 'Сабаққа қосылу' }).getAttribute('href');
    const response = await page.request.get(meet!, { maxRedirects: 0 });
    expect(response.status()).toBe(303);
    expect(response.headers().location).toBe('https://meet.google.com/abc-defg-hij');

    await kk.getByRole('button', { name: `«${dueTitle}» хабарландыруын жасыру` }).click();
    await expect(kk.getByText(dueTitle)).toHaveCount(0);
    await page.reload();
    await expect(lesson).toBeVisible();
    await expect(kk.getByText(dueTitle)).toHaveCount(0);
    await db.rpc(tutor, 'tutor_cancel_lesson_v1', { target_lesson: lessonId });
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(kk).toHaveCount(0);
  } finally {
    await context.close();
    await db.close();
  }
});
