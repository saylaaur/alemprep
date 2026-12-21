import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { seedTutorHomeworkTopic } from '../fixtures/tutor-homework';
import { createTutorTestHarness } from './tutor-test-harness';

for (const locale of ['ru', 'kk'] as const) {
  test(`tutor publishes ${locale} homework and sees both submitted score and pending pupil`, async ({ browser }) => {
    test.skip(process.env.TUTOR_PILOT_ENABLED !== 'true', 'Tutor pilot disabled');
    const { db, login, hosted } = await createTutorTestHarness();
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      const [tutor, operator, learner, pending] = await Promise.all(
        ['tutor', 'operator', 'learner', 'pending'].map((name) => db.actor(`homework-browser-${name}`)),
      );
      await db.execute("UPDATE public.profiles SET second_subject='physics' WHERE id IN ($1,$2,$3)", [tutor.id, learner.id, pending.id]);
      await db.execute("UPDATE public.profiles SET full_name=CASE WHEN id=$1 THEN 'Synthetic A' ELSE 'Synthetic B' END WHERE id IN ($1,$2)",
        [learner.id, pending.id]);
      await db.execute("INSERT INTO public.tutor_staff(user_id, role) VALUES ($1,'tutor'),($2,'operator')", [tutor.id, operator.id]);
      const groupName = `Homework ${locale} ${randomUUID().slice(0, 8)}`;
      const group = await db.rpc(tutor, 'tutor_create_group_v1', { group_name: groupName, group_locale: locale, group_seats: 5 });
      expect(group.status).toBe(200);
      for (const pupil of [learner, pending]) {
        const grant = await db.rpc(operator, 'tutor_record_payment_v1', {
          target_group: group.data, student_email: pupil.email, reference: randomUUID(), days: 30,
        });
        expect(grant.status).toBe(200);
      }
      const topic = await seedTutorHomeworkTopic(db, hosted);
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      await login(page, tutor);
      await page.goto('/ru/tutoring');
      await page.locator('section').filter({ has: page.getByRole('heading', { name: groupName }) })
        .getByRole('link', { name: 'Домашние задания' }).click();
      const title = `Homework ${locale} ${randomUUID().slice(0, 8)}`;
      await page.getByLabel('Название работы').fill(title);
      await page.getByRole('combobox', { name: 'Тема' }).selectOption(topic!);
      await page.getByLabel('Количество задач').fill('1');
      await page.getByLabel('Сдать до (Алматы)').fill(new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 16));
      await page.getByRole('button', { name: 'Опубликовать домашку' }).click();
      const work = page.getByRole('link', { name: new RegExp(title) });
      await expect(work).toContainText('Сдали 0 из 2');
      const path = (await work.getAttribute('href'))!.replace(/^\/ru/, `/${locale}`);

      await login(page, learner);
      await page.goto(path);
      await expect(page.getByText(locale === 'ru' ? 'Вычисли два плюс два' : 'Екіге екіні қос')).toBeVisible();
      expect(await page.content()).not.toContain('Private synthetic explanation');
      await page.getByRole('radio', { name: locale === 'ru' ? 'A 4' : 'B 5' }).click();
      await page.getByRole('button', { name: locale === 'ru' ? 'Сдать домашку' : 'Үй тапсырмасын тапсыру' }).click();
      const score = locale === 'ru' ? '1 из 1 баллов' : '1 балдың 0-і';
      await expect(page.getByRole('status')).toContainText(score);
      await page.reload();
      await expect(page.getByText(score)).toBeVisible();

      await login(page, tutor);
      await page.goto(path.replace(/^\/kk/, '/ru'));
      await expect(page.getByRole('heading', { name: 'Сдали 1 из 2' })).toBeVisible();
      await expect(page.getByRole('row', { name: /Synthetic A/ })).toContainText(
        locale === 'ru' ? '1 из 1 баллов' : '0 из 1 баллов',
      );
      await expect(page.getByRole('row', { name: /Synthetic B/ })).toContainText('Не сдано');
    } finally {
      await context.close();
      await db.close();
    }
  });
}
