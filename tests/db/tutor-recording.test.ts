import { expect, test } from 'vitest';
import { createDbHarness } from './helpers';
import { seedTutorBoardLesson } from '../fixtures/tutor-board';

test('recording reservation and private storage are scoped to the tutor and the finished lesson', async () => {
  const db = await createDbHarness();
  try {
    const { tutor, otherTutor, pupil, groupId, lessonId } = await seedTutorBoardLesson(db);
    const target = { target_lesson: lessonId };
    const upload = { ...target, actor: tutor.id, media: 'video/webm', bytes: 4096 };
    expect((await db.rpc('service', 'tutor_reserve_recording_v1', upload)).data).toEqual({ status: 'notEnded' });
    await db.execute("UPDATE public.tutor_lessons SET starts_at=now()-interval '2 hours', ends_at=now()-interval '1 hour' WHERE id=$1", [lessonId]);
    expect((await db.rpc('service', 'tutor_reserve_recording_v1', { ...upload, actor: pupil.id })).data).toEqual({ status: 'denied' });
    expect((await db.rpc('service', 'tutor_reserve_recording_v1', { ...upload, actor: otherTutor.id })).data).toEqual({ status: 'denied' });
    expect([403, 404]).toContain((await db.rpc(tutor, 'tutor_reserve_recording_v1', upload)).status);
    const reserved = await db.rpc('service', 'tutor_reserve_recording_v1', upload);
    expect(reserved.data).toMatchObject({ status: 'reserved', id: expect.any(String), path: expect.stringContaining(lessonId) });
    expect(await db.rpc('service', 'tutor_reserve_recording_v1', upload)).toEqual(reserved);
    expect((await db.rpc('service', 'tutor_reserve_recording_v1', { ...upload, bytes: 8192 })).data).toEqual({ status: 'conflict' });
    const { path } = reserved.data as { path: string };
    expect((await db.rpc(tutor, 'tutor_recording_upload_allowed', { object_path: path })).data).toBe(true);
    expect((await db.rpc(pupil, 'tutor_recording_upload_allowed', { object_path: path })).data).toBe(false);
    expect((await db.rpc(tutor, 'tutor_recording_upload_allowed', { object_path: `${path}.other` })).data).toBe(false);
    expect((await db.rpc('service', 'tutor_publish_recording_v1', { ...target, actor: tutor.id })).data).toBe('notUploaded');
    expect((await db.rpc(pupil, 'tutor_recordings_group_v1', { target_group: groupId })).data).toMatchObject({ lessons: [] });
    expect((await db.rpc(pupil, 'tutor_recording_lesson_v1', target)).data).toBeNull();
    expect((await db.rpc('service', 'tutor_recording_playback_v1', { ...target, actor: tutor.id })).data).toBeNull();
    expect(await db.scalar("SELECT public FROM storage.buckets WHERE id='tutor-lesson-recordings'")).toBe(false);
  } finally {
    await db.close();
  }
});
