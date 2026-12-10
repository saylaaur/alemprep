'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/routing';
import { joinPilotClass } from '@/lib/supabase/pilot-access-actions';

type JoinErrorMessage = 'joinError' | 'joinRetry' | 'joinExpired' | 'joinSignInAgain';

export function JoinClass({ initialCode = '', practiceTopic }: { initialCode?: string; practiceTopic?: string | null }) {
  const t = useTranslations('teacher');
  const [token, setToken] = useState(() => (/^[A-Za-z0-9_-]{22,128}$/.test(initialCode.trim()) ? initialCode.trim() : ''));
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<'idle' | 'joined' | JoinErrorMessage>('idle');
  const pending = useRef<{ token: string; operationId: string } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || status === 'joined') return;
    setBusy(true);
    setStatus('idle');
    try {
      const value = token.trim();
      if (pending.current?.token !== value) pending.current = { token: value, operationId: crypto.randomUUID() };
      const result = await joinPilotClass(pending.current);
      if (result.ok) {
        setStatus('joined');
        return;
      }
      switch (result.error) {
        case 'temporarily-unavailable':
        case 'rate-limited':
          setStatus('joinRetry');
          break;
        case 'expired':
          setStatus('joinExpired');
          break;
        case 'unauthenticated':
          setStatus('joinSignInAgain');
          break;
        default:
          setStatus('joinError');
      }
    } catch {
      setStatus('joinRetry');
    } finally {
      setBusy(false);
    }
  }

  const errorMessage = status === 'idle' || status === 'joined' ? null : status;

  return <form className="mx-auto max-w-lg rounded-xl border bg-card p-6 space-y-4" onSubmit={submit}>
    <p className="text-sm text-muted-foreground">{t('joinHelp')}</p>
    <label htmlFor="join-token" className="block text-sm font-medium">{t('inviteCode')}</label>
    <input id="join-token" value={token} onChange={(event) => { setToken(event.target.value); setStatus('idle'); }} disabled={busy} autoComplete="off" autoCapitalize="none" spellCheck={false} required minLength={22} maxLength={128} className="w-full rounded-lg border bg-background p-3" />
    <Button disabled={busy || status === 'joined'} type="submit">
      {busy ? t('loading') : t(status === 'joinRetry' ? 'retryJoin' : 'join')}
    </Button>
    {errorMessage && <p role="alert" className="text-sm text-destructive">{t(errorMessage)}</p>}
    {status === 'joined' && <div role="status" className="space-y-3">
      <p>{t('joined')}</p>
      <Button asChild>
        <Link href={practiceTopic ? { pathname: '/onboarding', query: { classTopic: practiceTopic } } : '/subjects'}>
          {t(practiceTopic ? 'openPracticeTopic' : 'startPractice')}
        </Link>
      </Button>
    </div>}
  </form>;
}
