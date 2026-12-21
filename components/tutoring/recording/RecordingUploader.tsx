'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { Upload } from 'tus-js-client';
import { Button } from '@/components/ui/button';
import { createClient } from '@/lib/supabase/client';
import { prepareRecordingUpload, publishLessonRecording, removeLessonRecording } from '@/lib/tutoring/recording-actions';
import { mediaTypeForFile, recordingBucket, type RecordingChange } from '@/lib/tutoring/recordings';

type RecordingState = 'empty' | 'uploading' | 'published' | 'removing';

export function RecordingUploader({ lessonId, limit, canUpload, state }: {
  lessonId: string;
  limit: number;
  canUpload: boolean;
  state: RecordingState;
}) {
  const t = useTranslations('tutoring.recording');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<RecordingChange | null>(null);
  const [pending, setPending] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const transfer = useRef<Upload | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  const inFlight = useRef(false);
  const uploading = state === 'uploading' || pending;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      void transfer.current?.abort().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);

  async function run(task: () => Promise<RecordingChange>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setProgress(null);
    setResult(null);
    try {
      const outcome = await task();
      if (!alive.current) return;
      setResult(outcome);
      if (outcome === 'removed' || outcome === 'published') {
        setFile(null);
        if (fileInput.current) fileInput.current.value = '';
        setPending(false);
        setConfirmRemove(false);
      }
    } catch {
      if (alive.current) setResult('unavailable');
    } finally {
      transfer.current = null;
      inFlight.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function uploadFile(selected: File): Promise<RecordingChange> {
    const media = mediaTypeForFile(selected);
    if (!media || selected.size === 0) return 'invalidFile';
    if (selected.size > limit) return 'tooLarge';
    const reservation = await prepareRecordingUpload({ lessonId, media, bytes: selected.size });
    if (!alive.current) return 'unavailable';
    if (reservation.status === 'uploaded') return publishLessonRecording(lessonId, reservation.id);
    if (reservation.status !== 'reserved') return reservation.status;
    if (!reservation.endpoint) return 'unavailable';
    setPending(true);
    const { endpoint, path, id } = reservation;
    const { Upload: ResumableUpload } = await import('tus-js-client');
    if (!alive.current) return 'unavailable';
    const supabase = createClient();
    const target = new URL(endpoint);
    const isUploadLocation = (url: string) => {
      const location = new URL(url, target);
      return location.origin === target.origin && (location.pathname === target.pathname || location.pathname.startsWith(`${target.pathname}/`));
    };
    await new Promise<void>((resolve, reject) => {
      const upload = new ResumableUpload(selected, {
        endpoint,
        chunkSize: 6 * 1024 * 1024,
        retryDelays: [0, 1000, 3000, 5000],
        removeFingerprintOnSuccess: true,
        uploadDataDuringCreation: true,
        fingerprint: async () => [endpoint, path, selected.name, selected.size, selected.lastModified].join('|'),
        metadata: { bucketName: recordingBucket, objectName: path, contentType: media, cacheControl: '0' },
        async onBeforeRequest(request) {
          if (!isUploadLocation(request.getURL()) || !alive.current) throw new Error('Upload paused');
          const { data, error } = await supabase.auth.getSession();
          if (error || !data.session?.access_token) throw new Error('Upload session unavailable');
          request.setHeader('Authorization', `Bearer ${data.session.access_token}`);
          request.setHeader('apikey', process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
        },
        onProgress(sent, total) {
          if (alive.current && total > 0) setProgress(Math.min(100, Math.round(100 * sent / total)));
        },
        onSuccess: () => resolve(),
        onError() { reject(new Error('Recording upload failed')); },
      });
      transfer.current = upload;
      void upload.findPreviousUploads().catch(() => []).then((previous) => {
        if (!alive.current) return reject(new Error('Upload paused'));
        const resumable = previous.find((entry) => entry.uploadUrl && isUploadLocation(entry.uploadUrl)
          && Date.now() - Date.parse(entry.creationTime) < 23 * 3600_000);
        if (resumable) upload.resumeFromPreviousUpload(resumable);
        upload.start();
      }).catch(reject);
    });
    return publishLessonRecording(lessonId, id);
  }

  return <section className="grid gap-4 rounded-2xl border bg-card p-5">
    {canUpload && state !== 'published' && state !== 'removing' && <>
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{t('uploadTitle')}</h2>
        <p className="text-sm text-muted-foreground">{t('uploadHelp', { size: limit / (1024 * 1024) })}</p>
      </div>
      <label className="grid gap-1.5 text-sm font-medium">{t('file')}
        <input ref={fileInput} type="file" accept=".mp4,.webm,.mov" disabled={busy}
          className="w-full min-w-0 rounded-xl border bg-background p-2 file:mr-2 file:rounded-full file:border-0 file:bg-accent file:px-3 file:py-1.5"
          onChange={(event) => { setFile(event.target.files?.[0] ?? null); setResult(null); }} />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button disabled={!file || busy} onClick={() => { if (file) void run(() => uploadFile(file)); }}>
          {t(uploading ? 'resume' : 'upload')}
        </Button>
        {uploading && <Button disabled={busy} variant="outline" onClick={() => void run(() => publishLessonRecording(lessonId))}>
          {t('finish')}
        </Button>}
      </div>
    </>}
    {busy && <div role="status" className="space-y-2 text-sm text-muted-foreground">
      <p>{progress !== null ? t('progress', { value: progress }) : t('working')}</p>
      {progress !== null && <progress className="w-full accent-primary" max={100} value={progress} aria-label={t('uploadTitle')} />}
    </div>}
    {result && <p role={result === 'published' || result === 'removed' ? 'status' : 'alert'} className="text-sm">
      {t(`result.${result}`)}
    </p>}
    {(uploading || state === 'published' || state === 'removing') && <>
      {confirmRemove || state === 'removing'
        ? <div className="flex flex-wrap gap-2">
          <p className="w-full text-sm">{t('removePrompt')}</p>
          <Button disabled={busy} variant="destructive" onClick={() => void run(() => removeLessonRecording(lessonId))}>
            {t('confirmRemove')}
          </Button>
          {state !== 'removing' && <Button disabled={busy} variant="ghost" onClick={() => setConfirmRemove(false)}>{t('cancel')}</Button>}
        </div>
        : <Button className="w-fit" disabled={busy} variant="ghost" onClick={() => setConfirmRemove(true)}>{t('remove')}</Button>}
    </>}
  </section>;
}
