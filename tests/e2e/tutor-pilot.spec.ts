import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createTutorTestHarness } from './tutor-test-harness';

test('tutor schedules a lesson, operator confirms access and KK student can open Meet', async ({ browser }) => {
  test.skip(process.env.TUTOR_PILOT_ENABLED !== 'true', 'Tutor pilot disabled');
  const { db, login } = await createTutorTestHarness();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const [tutor, operator, pupil] = await Promise.all(
      ['tutor', 'operator', 'pupil'].map(name => db.actor(`tutoring-e2e-${name}`)),
    );
    await db.execute("UPDATE public.profiles SET second_subject='physics' WHERE id IN ($1,$2,$3)", [tutor.id, operator.id, pupil.id]);
    await db.execute("INSERT INTO public.tutor_staff(user_id, role) VALUES ($1,'tutor'),($2,'operator')", [tutor.id, operator.id]);
    const name = `Demo ${randomUUID().slice(0, 8)}`;
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    await login(page, tutor);
    await page.goto('/ru/dashboard');
    await page.getByRole('link', { name: 'Мои занятия' }).click();
    await expect(page.getByRole('heading', { name: 'Кабинет репетитора' })).toBeVisible();
    await page.getByLabel('Название группы').fill(name);
    await page.getByLabel('Язык занятий').selectOption('kk');
    await page.getByRole('button', { name: 'Создать группу' }).click();
    const group = page.locator('section').filter({ has: page.getByRole('heading', { name }) });
    await expect(group).toBeVisible();
    await group.locator('summary').filter({ hasText: 'Добавить урок' }).click();
    await group.getByLabel('Тема урока').fill('Квадрат теңдеулер');
    const start = new Date(Date.now() + (5 * 60 + 5) * 60_000).toISOString().slice(0, 16);
    await group.getByLabel('Дата и время в Алматы').fill(start);
    await group.getByLabel('Ссылка Google Meet').fill('https://meet.google.com/abc-defg-hij');
    await group.getByRole('button', { name: 'Добавить урок' }).click();
    await expect(group.getByText('Квадрат теңдеулер')).toBeVisible();

    await login(page, operator);
    await page.goto('/ru/tutoring');
    const choice = await page.getByRole('option', { name: new RegExp(name), includeHidden: true }).getAttribute('value');
    expect(choice).toBeTruthy();
    await page.getByRole('combobox', { name: 'Группа', exact: true }).selectOption(choice!);
    await page.getByLabel('Почта ученика в AlemPrep').fill(pupil.email);
    await page.locator('section').filter({ has: page.getByRole('heading', { name: 'Доступ по оплате' }) })
      .getByRole('textbox', { name: 'Номер платежа' }).filter({ visible: true }).fill(randomUUID());
    await page.getByRole('button', { name: 'Подтвердить оплату' }).click();
    await expect(page.getByRole('status')).toHaveText('Сохранено.');

    await login(page, pupil);
    await page.goto('/kk/tutoring');
    await expect(page.getByRole('heading', { name: 'Менің сабақтарым' })).toBeVisible();
    const schedule = page.locator('section').filter({ has: page.getByRole('heading', { name }) });
    await expect(schedule.getByText('Квадрат теңдеулер')).toBeVisible();
    const link = await schedule.getByRole('link', { name: 'Meet арқылы қосылу' }).getAttribute('href');
    const response = await page.request.get(link!, { maxRedirects: 0 });
    expect(response.status()).toBe(303);
    expect(response.headers().location).toBe('https://meet.google.com/abc-defg-hij');
    expect(response.headers()['cache-control']).toContain('no-store');
  } finally {
    await context.close();
    await db.close();
  }
});
