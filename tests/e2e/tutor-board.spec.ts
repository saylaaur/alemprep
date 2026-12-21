import { expect, test, type Page } from '@playwright/test';
import { seedTutorBoardLesson } from '../fixtures/tutor-board';
import { createTutorTestHarness } from './tutor-test-harness';

async function inkAtCenter(page: Page) {
  return page.locator('canvas').evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext('2d')?.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[3] ?? 0);
}

test('tutor shares live ink, reopens a saved board and keeps it private from pupils', async ({ browser }) => {
  test.skip(process.env.TUTOR_PILOT_ENABLED !== 'true', 'Tutor pilot disabled');
  const { db, login } = await createTutorTestHarness();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const { tutor, otherTutor, pupil, groupName, groupId, lessonId, lessonTitle } = await seedTutorBoardLesson(db);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    await login(page, tutor);
    await page.goto('/ru/tutoring');
    const group = page.locator('section').filter({ has: page.getByRole('heading', { name: groupName }) });
    await group.getByRole('link', { name: 'Открыть доску' }).click();
    await expect(page.getByRole('heading', { name: lessonTitle })).toBeVisible();

    const [present] = await Promise.all([
      page.waitForEvent('popup'),
      page.getByRole('link', { name: 'Открыть для показа' }).click(),
    ]);
    await expect(present.locator('canvas')).toBeVisible();
    await expect(present.locator('main').getByRole('button')).toHaveCount(0);
    await page.bringToFront();
    const board = (await page.locator('canvas').boundingBox())!;
    const x = board.x + board.width / 2;
    const y = board.y + board.height / 2;
    await page.mouse.move(x - board.width * 0.2, y);
    await page.mouse.down();
    await page.mouse.move(x + board.width * 0.2, y, { steps: 12 });
    await expect.poll(() => inkAtCenter(present)).toBeGreaterThan(0);
    await page.mouse.up();
    await expect(page.getByRole('status')).toHaveText('Доска сохранена.');
    await page.reload();
    await expect.poll(() => inkAtCenter(page)).toBeGreaterThan(0);

    await page.getByRole('button', { name: 'Ластик' }).click();
    await page.mouse.move(x, y - 20);
    await page.mouse.down();
    await page.mouse.move(x, y + 20);
    await page.mouse.up();
    await expect.poll(() => inkAtCenter(present)).toBe(0);
    await page.getByRole('button', { name: 'Отменить штрих' }).click();
    await expect.poll(() => inkAtCenter(present)).toBeGreaterThan(0);
    await expect(page.getByRole('status')).toHaveText('Доска сохранена.');
    await present.close();

    await db.execute("UPDATE public.tutor_lessons SET starts_at=now()-interval '2 hours', ends_at=now()-interval '1 hour 10 min' WHERE id=$1",
      [lessonId]);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/kk/tutoring');
    await page.getByRole('link', { name: 'Сақталған тақталар' }).click();
    await expect(page).toHaveURL(new RegExp(`/kk/tutoring/groups/${groupId}/boards$`));
    await page.getByRole('link', { name: new RegExp(lessonTitle) }).click();
    await expect.poll(() => inkAtCenter(page)).toBeGreaterThan(0);
    await expect(page.getByRole('status')).toHaveText('Тақта сақталды.');

    for (const actor of [pupil, otherTutor]) {
      await login(page, actor);
      await page.goto(`/ru/tutoring/lessons/${lessonId}/board/present`);
      await expect(page.locator('canvas')).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Открыть для показа' })).toHaveCount(0);
    }
  } finally {
    await context.close();
    await db.close();
  }
});
