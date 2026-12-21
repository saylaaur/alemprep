import { expect, test, type Page } from '@playwright/test';
import { recordingBucket } from '@/lib/tutoring/recordings';
import { seedTutorBoardLesson } from '../fixtures/tutor-board';
import { createTutorTestHarness } from './tutor-test-harness';

async function syntheticScreenRecording(page: Page) {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 64;
    const context = canvas.getContext('2d')!;
    const stream = canvas.captureStream(15);
    try {
      const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
      const parts: Blob[] = [];
      recorder.ondataavailable = (event) => { if (event.data.size) parts.push(event.data); };
      const completed = new Promise<Blob>((resolve, reject) => {
        recorder.onstop = () => resolve(new Blob(parts, { type: 'video/webm' }));
        recorder.onerror = () => reject(new Error('Synthetic recording failed'));
      });
      recorder.start();
      for (let frame = 0; frame < 10; frame++) {
        context.fillStyle = frame % 2 ? '#047857' : '#1d4ed8';
        context.fillRect(0, 0, 96, 64);
        await new Promise((resolve) => setTimeout(resolve, 70));
      }
      recorder.stop();
      return Array.from(new Uint8Array(await (await completed).arrayBuffer()));
    } finally {
      stream.getTracks().forEach((track) => track.stop());
    }
  });
  return Buffer.from(bytes);
}

test('tutor uploads a real clip and only the active pupil can play it', async ({ browser }) => {
  test.skip(process.env.TUTOR_PILOT_ENABLED !== 'true', 'Tutor pilot disabled');
  const { db, login } = await createTutorTestHarness();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  let fixtureLesson: string | undefined;
  try {
    const { tutor, pupil, otherTutor, operator, groupName, groupId, lessonId, lessonTitle } = await seedTutorBoardLesson(db);
    fixtureLesson = lessonId;
    await db.execute("UPDATE public.tutor_lessons SET starts_at=now()-interval '2 hours', ends_at=now()-interval '1 hour' WHERE id=$1", [lessonId]);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    await login(page, tutor);
    await page.goto('/ru/tutoring');
    await page.locator('section').filter({ has: page.getByRole('heading', { name: groupName }) })
      .getByRole('link', { name: 'Записи уроков' }).click();
    await page.getByRole('link', { name: new RegExp(lessonTitle) }).click();
    const recording = await syntheticScreenRecording(page);
    expect(recording.length).toBeGreaterThan(100);
    await page.getByLabel('Видео урока').setInputFiles({ name: 'synthetic-lesson.webm', mimeType: 'video/webm', buffer: recording });
    const interrupt = /\/storage\/v1\/upload\/resumable(?:\/|$)/;
    let interrupted = false;
    await page.route(interrupt, (route) => {
      if (interrupted || route.request().method() !== 'POST') return route.continue();
      interrupted = true;
      return route.abort('connectionreset');
    });
    await page.getByRole('button', { name: 'Загрузить и опубликовать' }).click();
    await expect(page.getByRole('button', { name: 'Смотреть запись' })).toBeVisible({ timeout: 30_000 });
    expect(interrupted).toBe(true);

    await db.execute("UPDATE public.tutor_access_grants SET ends_at=now()+interval '1 minute' WHERE student_id=$1 AND group_id=$2",
      [pupil.id, groupId]);
    const grant = await db.rpc('service', 'tutor_recording_playback_v1', { actor: pupil.id, target_lesson: lessonId });
    expect(grant.data).toHaveProperty('seconds');
    expect((grant.data as { seconds: number }).seconds).toBeGreaterThan(0);
    expect((grant.data as { seconds: number }).seconds).toBeLessThanOrEqual(60);
    await login(page, pupil);
    await page.goto(`/kk/tutoring/groups/${groupId}/recordings`);
    await page.getByRole('link', { name: new RegExp(lessonTitle) }).click();
    await page.getByRole('button', { name: 'Жазбаны көру' }).click();
    await expect.poll(() => page.locator('video').evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThanOrEqual(2);
    await expect.poll(() => page.locator('video').evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(0);

    await login(page, otherTutor);
    await page.goto(`/ru/tutoring/lessons/${lessonId}/recording`);
    await expect(page.getByRole('button', { name: 'Смотреть запись' })).toHaveCount(0);
    await db.execute(`UPDATE public.tutor_access_grants SET starts_at=now()-interval '2 days', ends_at=now()-interval '1 day'
      WHERE student_id=$1 AND group_id=$2`, [pupil.id, groupId]);
    const otherGroup = await db.rpc(otherTutor, 'tutor_create_group_v1', {
      group_name: 'Synthetic second group', group_locale: 'kk', group_seats: 5,
    });
    expect(otherGroup.status).toBe(200);
    expect((await db.rpc(operator, 'tutor_record_payment_v1', {
      target_group: otherGroup.data, student_email: pupil.email, reference: crypto.randomUUID(), days: 30,
    })).status).toBe(200);
    expect((await db.rpc('service', 'tutor_recording_playback_v1', { actor: pupil.id, target_lesson: lessonId })).data).toBeNull();
    await login(page, pupil);
    await page.goto(`/kk/tutoring/lessons/${lessonId}/recording`);
    await expect(page.getByRole('button', { name: 'Жазбаны көру' })).toHaveCount(0);

    await login(page, tutor);
    await page.goto(`/ru/tutoring/lessons/${lessonId}/recording`);
    await page.getByRole('button', { name: 'Удалить запись', exact: true }).click();
    await page.getByRole('button', { name: 'Подтвердить удаление' }).click();
    await expect(page.getByLabel('Видео урока')).toBeVisible();
    expect((await db.adminClient().storage.from(recordingBucket).list(lessonId)).data).toEqual([]);
  } finally {
    try {
      if (fixtureLesson) {
        const storage = db.adminClient().storage.from(recordingBucket);
        const files = await storage.list(fixtureLesson);
        if (files.data?.length) await storage.remove(files.data.map((file) => `${fixtureLesson}/${file.name}`));
      }
    } finally {
      await context.close();
      await db.close();
    }
  }
});
