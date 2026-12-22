'use client';

import { Bell, ExternalLink, X } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/routing';
import { dismissTutorNotification } from '@/lib/tutoring/notification-actions';
import { tutorNotifications, type TutorNotification } from '@/lib/tutoring/notifications';

const pollMs = 60_000;
const noticeKey = (notice: TutorNotification) => `${notice.kind}:${notice.id}`;

export function TutorNotifications({ locale }: { locale: string }) {
  const t = useTranslations('tutoring.notifications');
  const format = useFormatter();
  const [notices, setNotices] = useState<TutorNotification[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [dismissFailed, setDismissFailed] = useState(false);
  const [dismissing, startDismiss] = useTransition();
  const dismissed = useRef(new Set<string>());

  useEffect(() => {
    const controller = new AbortController();
    let loading = false;

    async function refresh() {
      if (document.visibilityState !== 'visible' || loading) return;
      loading = true;
      try {
        const response = await fetch('/api/tutoring/notifications', { signal: controller.signal });
        if (!response.ok) throw new Error('Notifications unavailable');
        const items = tutorNotifications.parse(await response.json());
        if (controller.signal.aborted) return;
        setNotices(items.filter((item) => !dismissed.current.has(noticeKey(item))));
        setLoadFailed(false);
      } catch {
        if (!controller.signal.aborted) setLoadFailed(true);
      } finally {
        loading = false;
      }
    }

    void refresh();
    const timer = window.setInterval(refresh, pollMs);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  function dismiss(notice: TutorNotification) {
    setDismissFailed(false);
    startDismiss(async () => {
      try {
        if (!await dismissTutorNotification({ id: notice.id, kind: notice.kind })) throw new Error('Could not dismiss');
        const key = noticeKey(notice);
        dismissed.current.add(key);
        setNotices((current) => current.filter((item) => noticeKey(item) !== key));
      } catch {
        setDismissFailed(true);
      }
    });
  }

  if (notices.length === 0 && !loadFailed && !dismissFailed) return null;

  return <section aria-labelledby="tutor-notifications-heading" className="rounded-2xl border bg-card px-4 py-3 sm:px-6">
    <h2 id="tutor-notifications-heading" className="flex items-center gap-2 py-2 font-semibold">
      <Bell className="size-4 text-primary" aria-hidden />{t('title')}
    </h2>
    {loadFailed && <p role="status" className="py-2 text-sm text-muted-foreground">{t('loadError')}</p>}
    {dismissFailed && <p role="status" className="py-2 text-sm text-destructive">{t('dismissError')}</p>}
    <ul className="divide-y divide-border" aria-live="polite" aria-relevant="additions">
      {notices.map((notice) => <li key={noticeKey(notice)} className="flex items-start gap-1 py-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <p className="text-xs font-medium text-primary">{t(`kind.${notice.kind}`)}</p>
            <p className="break-words font-medium">{notice.title}</p>
            <p className="break-words text-xs text-muted-foreground">
              {notice.groupName} · {notice.kind !== 'lesson' && `${t('dueBefore')} `}<time dateTime={notice.eventAt}>{format.dateTime(new Date(notice.eventAt), {
                dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Almaty',
              })}</time>
            </p>
          </div>
          <Button asChild variant="outline" size="sm">
            {notice.kind === 'lesson'
              ? <a href={`/${locale}/tutoring/lessons/${notice.id}/meet`} target="_blank" rel="noopener noreferrer">
                {t('openLesson')} <ExternalLink className="size-3.5" aria-hidden />
              </a>
              : <Link href={{ pathname: '/tutoring/homework/[workId]', params: { workId: notice.id } }} prefetch={false}>
                {t('openHomework')}
              </Link>}
          </Button>
        </div>
        <button type="button" aria-label={t('dismiss', { title: notice.title })} disabled={dismissing}
          onClick={() => dismiss(notice)}
          className="grid size-10 shrink-0 place-items-center rounded-xl text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
          <X className="size-4" aria-hidden />
        </button>
      </li>)}
    </ul>
  </section>;
}
