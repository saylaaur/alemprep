'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { isTemporaryAuthError } from '@/lib/supabase/auth-errors';
import { getRequestAuth } from '@/lib/supabase/request-auth';
import { isTutorPilotEnabled } from './access';
import { recordingSizeLimit, recordingUploadEndpoint } from './recording-config';
import {
  recordingBucket, recordingChange, recordingMediaType, recordingReservation,
  type RecordingChange, type RecordingPlayback, type RecordingPreparation,
} from './recordings';

async function recordingActor(): Promise<{ id: string } | { error: 'denied' | 'unavailable' }> {
  if (!isTutorPilotEnabled()) return { error: 'denied' };
  const { user, error } = await getRequestAuth();
  if (isTemporaryAuthError(error)) return { error: 'unavailable' };
  return user ? { id: user.id } : { error: 'denied' };
}

function refreshRecordings() {
  revalidatePath('/[locale]/tutoring/groups/[groupId]/recordings', 'page');
  revalidatePath('/[locale]/tutoring/lessons/[lessonId]/recording', 'page');
}

const upload = z.object({ lessonId: z.uuid(), media: recordingMediaType, bytes: z.number().int().positive() }).strict();

export async function prepareRecordingUpload(input: unknown): Promise<RecordingPreparation> {
  try {
    const parsed = upload.safeParse(input);
    if (!parsed.success) return { status: 'invalidFile' };
    if (parsed.data.bytes > recordingSizeLimit()) return { status: 'tooLarge' };
    const actor = await recordingActor();
    if ('error' in actor) return { status: actor.error };
    const { lessonId, media, bytes } = parsed.data;
    const { data, error } = await createAdminClient().rpc('tutor_reserve_recording_v1', {
      actor: actor.id, target_lesson: lessonId, media, bytes,
    });
    const result = recordingReservation.safeParse(data);
    if (error || !result.success) return { status: 'unavailable' };
    if (result.data.status !== 'reserved') return result.data;
    return { ...result.data, endpoint: recordingUploadEndpoint(process.env.NEXT_PUBLIC_SUPABASE_URL!) };
  } catch {
    return { status: 'unavailable' };
  }
}

export async function publishLessonRecording(lessonId: string, recordingId?: string): Promise<RecordingChange> {
  if (!z.uuid().safeParse(lessonId).success || (recordingId !== undefined && !z.uuid().safeParse(recordingId).success)) {
    return 'invalidFile';
  }
  try {
    const actor = await recordingActor();
    if ('error' in actor) return actor.error;
    const { data, error } = await createAdminClient().rpc('tutor_publish_recording_v1', {
      actor: actor.id, target_lesson: lessonId, ...(recordingId ? { target_recording: recordingId } : {}),
    });
    const result = recordingChange.safeParse(data);
    if (error || !result.success) return 'unavailable';
    if (result.data === 'published') refreshRecordings();
    return result.data;
  } catch {
    return 'unavailable';
  }
}

export async function signLessonRecording(lessonId: string): Promise<RecordingPlayback> {
  if (!z.uuid().safeParse(lessonId).success) return { error: 'denied' };
  try {
    const actor = await recordingActor();
    if ('error' in actor) return actor;
    const client = createAdminClient();
    const { data, error } = await client.rpc('tutor_recording_playback_v1', { actor: actor.id, target_lesson: lessonId });
    if (error) return { error: 'unavailable' };
    if (data === null) return { error: 'denied' };
    const grant = z.object({ path: z.string(), seconds: z.number().int().min(1).max(300) }).safeParse(data);
    if (!grant.success) return { error: 'unavailable' };
    const signed = await client.storage.from(recordingBucket).createSignedUrl(grant.data.path, grant.data.seconds);
    return signed.error || !signed.data ? { error: 'unavailable' } : { url: signed.data.signedUrl };
  } catch {
    return { error: 'unavailable' };
  }
}

const removal = z.discriminatedUnion('status', [
  z.object({ status: z.literal('removing'), path: z.string(), id: z.uuid() }),
  z.object({ status: z.enum(['denied', 'removed', 'conflict']) }),
]);

export async function removeLessonRecording(lessonId: string): Promise<RecordingChange> {
  if (!z.uuid().safeParse(lessonId).success) return 'denied';
  try {
    const actor = await recordingActor();
    if ('error' in actor) return actor.error;
    const client = createAdminClient();
    const input = { actor: actor.id, target_lesson: lessonId };
    const started = await client.rpc('tutor_remove_recording_v1', input);
    const target = removal.safeParse(started.data);
    if (started.error || !target.success) return 'unavailable';
    if (target.data.status !== 'removing') {
      if (target.data.status === 'removed') refreshRecordings();
      return target.data.status;
    }
    const deleted = await client.storage.from(recordingBucket).remove([target.data.path]);
    if (deleted.error) {
      refreshRecordings();
      return 'unavailable';
    }
    const finished = await client.rpc('tutor_remove_recording_v1', { ...input, removed_id: target.data.id });
    refreshRecordings();
    const result = removal.safeParse(finished.data);
    return finished.error || !result.success || result.data.status === 'removing' ? 'unavailable' : result.data.status;
  } catch {
    return 'unavailable';
  }
}
