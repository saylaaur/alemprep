'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { signLessonRecording } from '@/lib/tutoring/recording-actions';

export function PrivateRecordingPlayer({ lessonId }: { lessonId: string }) {
  const t = useTranslations('tutoring.recording');
  const player = useRef<HTMLVideoElement | null>(null);
  const previousPosition = useRef(0);
  const shouldPlay = useRef(false);
  const lastRecovery = useRef(0);
  const loading = useRef(false);
  const [source, setSource] = useState<{ url: string; attempt: number } | null>(null);
  const [error, setError] = useState<'denied' | 'unavailable' | null>(null);
  const [pending, setPending] = useState(false);

  async function getSource(autoplay: boolean) {
    if (loading.current) return;
    loading.current = true;
    setPending(true);
    setError(null);
    shouldPlay.current = autoplay;
    try {
      const result = await signLessonRecording(lessonId);
      if ('url' in result) {
        setSource((previous) => ({ url: result.url, attempt: (previous?.attempt ?? 0) + 1 }));
      } else {
        setSource(null);
        setError(result.error);
      }
    } catch {
      setSource(null);
      setError('unavailable');
    } finally {
      loading.current = false;
      setPending(false);
    }
  }

  return <section className="grid gap-3 rounded-2xl border bg-card p-5">
    {source && <video key={source.attempt} ref={player} className="aspect-video w-full rounded-xl bg-black"
      src={source.url} controls playsInline preload="metadata" aria-label={t('video')}
      onTimeUpdate={(event) => { previousPosition.current = event.currentTarget.currentTime; }}
      onLoadedMetadata={(event) => {
        const element = event.currentTarget;
        if (previousPosition.current && previousPosition.current < element.duration) element.currentTime = previousPosition.current;
        if (shouldPlay.current) void element.play().catch(() => undefined);
      }}
      onError={() => {
        if (Date.now() - lastRecovery.current >= 15_000) {
          lastRecovery.current = Date.now();
          void getSource(player.current?.paused === false || shouldPlay.current);
        } else {
          setSource(null);
          setError('unavailable');
        }
      }}>
      {t('unsupported')}
    </video>}
    {pending && <p role="status" className="text-sm text-muted-foreground">{t('loadingVideo')}</p>}
    {error && <p role="alert" className="text-sm">{t(`playback.${error}`)}</p>}
    {!source && !pending && <Button className="w-fit" onClick={() => {
      lastRecovery.current = 0;
      void getSource(true);
    }}>{t(error ? 'retryVideo' : 'watch')}</Button>}
  </section>;
}
