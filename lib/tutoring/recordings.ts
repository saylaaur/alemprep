import { z } from 'zod';

export const recordingBucket = 'tutor-lesson-recordings';
export const recordingTypes = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
} as const;
export const recordingMediaType = z.enum(['video/mp4', 'video/webm', 'video/quicktime']);
export const maxRecordingBytes = 500 * 1024 * 1024;
export const defaultRecordingBytes = 50 * 1024 * 1024;

const state = z.enum(['empty', 'uploading', 'published', 'removing']);
export const recordingLesson = z.object({
  title: z.string(),
  groupId: z.uuid(),
  managed: z.boolean(),
  canUpload: z.boolean(),
  state,
});
export const groupRecordings = z.object({
  name: z.string(),
  managed: z.boolean(),
  lessons: z.array(z.object({
    id: z.uuid(), title: z.string(), startsAt: z.iso.datetime({ offset: true }), state,
  })),
});
export const recordingChange = z.enum([
  'published', 'removed', 'conflict', 'denied', 'notEnded', 'notUploaded', 'invalidFile', 'tooLarge', 'unavailable',
]);
export type RecordingChange = z.infer<typeof recordingChange>;

export const recordingReservation = z.discriminatedUnion('status', [
  z.object({ status: z.literal('reserved'), path: z.string(), id: z.uuid() }),
  z.object({ status: z.literal('uploaded'), id: z.uuid() }),
  z.object({ status: recordingChange.exclude(['removed', 'notUploaded']) }),
]);
export type RecordingPreparation = z.infer<typeof recordingReservation> & { endpoint?: string };

export type RecordingPlayback = { url: string } | { error: 'denied' | 'unavailable' };

export function mediaTypeForFile(file: Pick<File, 'name' | 'type'>) {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (extension !== 'mp4' && extension !== 'webm' && extension !== 'mov') return null;
  return recordingTypes[extension];
}
