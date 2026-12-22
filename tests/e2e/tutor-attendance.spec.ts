import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { seedTutorBoardLesson } from '../fixtures/tutor-board';
import { createTutorTestHarness } from './tutor-test-harness';

test('tutor records attendance and the pupil sees only their own status in KK', async ({ browser }) => {
  test.skip(process.env.TUTOR_PILOT_ENABLED !== 'true', 'Tutor pilot disabled');
  const { db, login } = await createTutorTestHarness();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const { tutor, pupil, operator, groupName, groupId, lessonId, lessonTitle } = await seedTutorBoardLesson(db);
    const otherPupil = await db.actor('attendance-second-pupil');
    expect((await db.rpc(operator, 'tutor_record_payment_v1', {
      target_group: groupId, student_email: otherPupil.email, reference: randomUUID(), days: 30,
    })).status).toBe(200);
    await db.execute("UPDATE public.profiles SET full_name='Synthetic Pupil A' WHERE id=$1", [pupil.id]);
    await db.execute("UPDATE public.profiles SET full_name='Synthetic Pupil B', second_subject='physics' WHERE id=$1", [otherPupil.id]);
    await db.execute("UPDATE public.tutor_access_grants SET starts_at=now()-interval '1 day' WHERE group_id=$1", [groupId]);
    await db.execute("UPDATE public.tutor_lessons SET starts_at=now()-interval '5 minutes', ends_at=now()+interval '45 minutes' WHERE id=$1", [lessonId]);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    await login(page, tutor);
    await page.goto('/ru/tutoring');
    await page.locator('section').filter({ has: page.getByRole('heading', { name: groupName }) })
      .getByRole('link', { name: 'Отметить посещение' }).click();
    await page.getByRole('button', { name: 'Все присутствовали' }).click();
    await page.getByRole('combobox', { name: 'Synthetic Pupil B' }).selectOption('absent');
    await page.getByRole('button', { name: 'Сохранить отметки' }).click();
    await expect(page.getByRole('status')).toHaveText('Отметки сохранены.');
    await page.reload();
    await expect(page.getByRole('combobox', { name: 'Synthetic Pupil A' })).toHaveValue('present');
    await expect(page.getByRole('combobox', { name: 'Synthetic Pupil B' })).toHaveValue('absent');

    await db.execute("UPDATE public.tutor_lessons SET ends_at=now()-interval '1 minute' WHERE id=$1", [lessonId]);
    await page.getByRole('link', { name: 'Посещаемость' }).click();
    await expect(page.getByRole('link', { name: new RegExp(lessonTitle) })).toContainText('Присутствовали 1 · Пропустили 1');

    await login(page, otherPupil);
    await page.goto('/kk/tutoring');
    await page.getByRole('link', { name: 'Менің сабаққа қатысуым' }).click();
    await expect(page.getByText(lessonTitle)).toBeVisible();
    await expect(page.getByText('Қатыспады', { exact: true })).toBeVisible();
    expect(await page.content()).not.toContain('Synthetic Pupil A');
    await page.goto(`/kk/tutoring/lessons/${lessonId}/attendance`);
    await expect(page.getByRole('combobox')).toHaveCount(0);
  } finally {
    await context.close();
    await db.close();
  }
});
