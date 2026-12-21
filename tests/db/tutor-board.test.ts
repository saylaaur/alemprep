import { expect, test } from 'vitest';
import { seedTutorBoardLesson } from '../fixtures/tutor-board';
import { createDbHarness } from './helpers';

test('lesson boards scope reads and writes to the tutor, serialize edits and preserve the archive', async () => {
  const db = await createDbHarness();
  try {
    const { tutor, otherTutor, operator, pupil, groupId, lessonId, lessonTitle } = await seedTutorBoardLesson(db);
    const lesson = { target_lesson: lessonId };
    expect((await db.rpc(tutor, 'tutor_lesson_board_v1', lesson)).data).toEqual({
      title: lessonTitle, revision: 0, updatedAt: null, drawing: null,
    });
    for (const actor of [pupil, otherTutor, operator]) {
      expect((await db.rpc(actor, 'tutor_lesson_board_v1', lesson)).data).toBeNull();
      expect((await db.rpc(actor, 'tutor_board_archive_v1', { target_group: groupId })).data).toBeNull();
    }
    expect((await db.rpc('anon', 'tutor_lesson_board_v1', lesson)).status).toBeGreaterThanOrEqual(400);

    const next = { version: 1, strokes: [{ tool: 'pen', size: 6, color: 'ink', points: [[800, 350], [900, 450]] }] };
    const competing = { ...next, strokes: [{ ...next.strokes[0], color: 'green' }] };
    const first = { ...lesson, actor: tutor.id, expected_revision: 0, next_drawing: next };
    expect((await db.rpc('service', 'tutor_save_lesson_board_v1', { ...first, actor: pupil.id })).data).toEqual({ status: 'denied' });
    expect([403, 404]).toContain((await db.rpc(tutor, 'tutor_save_lesson_board_v1', first)).status);
    const results = await Promise.all([
      db.rpc('service', 'tutor_save_lesson_board_v1', first),
      db.rpc('service', 'tutor_save_lesson_board_v1', { ...first, next_drawing: competing }),
    ]);
    expect(results.map(({ data }) => data)).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'saved', revision: 1 }),
      { status: 'conflict' },
    ]));
    const firstWon = (results[0].data as { status: string }).status === 'saved';
    const saved = firstWon ? next : competing;
    const replay = await db.rpc('service', 'tutor_save_lesson_board_v1', { ...first, next_drawing: saved });
    expect(replay.data).toMatchObject({ status: 'saved', revision: 1 });
    expect((await db.rpc(tutor, 'tutor_lesson_board_v1', lesson)).data).toMatchObject({ drawing: saved, revision: 1 });
    await db.execute("UPDATE public.tutor_lessons SET starts_at=now()-interval '2 hours', ends_at=now()-interval '1 hour 10 min' WHERE id=$1",
      [lessonId]);
    expect((await db.rpc(tutor, 'tutor_board_archive_v1', { target_group: groupId })).data).toMatchObject({
      boards: [{ id: lessonId, title: lessonTitle }],
    });
  } finally {
    await db.close();
  }
});
