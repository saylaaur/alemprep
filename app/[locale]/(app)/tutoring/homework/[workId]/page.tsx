import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageHeader } from '@/components/layout/PageHeader';
import { HomeworkPlayer } from '@/components/tutoring/HomeworkPlayer';
import { Link } from '@/i18n/routing';
import { toPublicQuestion } from '@/lib/content/public-question';
import { getRequestAuth } from '@/lib/supabase/request-auth';
import { isTemporaryAuthError } from '@/lib/supabase/auth-errors';
import { isTutorPilotEnabled } from '@/lib/tutoring/access';
import { tutorLocale } from '@/lib/tutoring/contracts';
import { readIssuedHomework } from '@/lib/tutoring/homework-repository';

export const dynamic = 'force-dynamic';

export default async function TutorHomeworkPage({ params }: { params: Promise<{ locale: string; workId: string }> }) {
  const { locale, workId } = await params;
  if (!isTutorPilotEnabled() || !tutorLocale.safeParse(locale).success || !z.uuid().safeParse(workId).success) notFound();
  setRequestLocale(locale);
  const [t, format, auth] = await Promise.all([getTranslations('tutoring'), getFormatter(), getRequestAuth()]);
  if (isTemporaryAuthError(auth.error)) throw new Error('Authentication is temporarily unavailable');
  if (!auth.user) notFound();
  const issued = await readIssuedHomework(auth.user.id, workId);
  if ('error' in issued) {
    if (issued.error === 'denied') notFound();
    throw new Error('Tutor homework is temporarily unavailable');
  }
  const { detail } = issued;
  const formatDate = (value: string) => format.dateTime(new Date(value), {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Almaty',
  });
  const deadline = formatDate(detail.dueAt);
  const completed = detail.report.filter((entry) => entry.submittedAt).length;
  return <>
    <PageHeader title={detail.title} subtitle={`${t(detail.locale)} · ${deadline} · ${t('timezone')}`} />
    <div className="mx-auto grid max-w-4xl gap-5 p-4 sm:p-6">
      <Link href={{ pathname: '/tutoring/groups/[groupId]/homework', params: { groupId: detail.groupId } }}
        className="w-fit text-sm font-medium text-primary hover:underline">← {t('homework.title')}</Link>
      {detail.managed ? <section className="overflow-x-auto rounded-2xl border bg-card p-5">
        <h2 className="mb-3 font-semibold">{t('homework.progress', { submitted: completed, total: detail.report.length })}</h2>
        <table className="w-full text-left text-sm">
          <thead className="text-muted-foreground"><tr>
            <th scope="col" className="p-2">{t('homework.student')}</th>
            <th scope="col" className="p-2">{t('homework.status')}</th>
            <th scope="col" className="p-2">{t('homework.result')}</th>
          </tr></thead>
          <tbody>{detail.report.map((entry) => <tr key={entry.id} className="border-t">
            <th scope="row" className="p-2 font-medium">{entry.name || t('homework.studentFallback', { id: entry.id.slice(0, 8) })}</th>
            <td className="p-2">{entry.submittedAt ? t('homework.submitted') : t('homework.waiting')}
              {entry.submittedAt && <time className="block text-xs text-muted-foreground" dateTime={entry.submittedAt}>{formatDate(entry.submittedAt)}</time>}</td>
            <td className="p-2">{entry.points !== null && entry.maxPoints !== null
              ? t('homework.score', { points: entry.points, max: entry.maxPoints }) : '—'}</td>
          </tr>)}</tbody>
        </table>
      </section> : detail.receipt ? <p role="status" className="rounded-2xl border bg-card p-5 font-medium">
        {t('homework.submitted')} · {t('homework.score', { points: detail.receipt.points, max: detail.receipt.maxPoints })}
      </p> : Date.parse(detail.dueAt) <= Date.now() ? <p>{t('homework.errors.expired')}</p>
        : issued.versions.length !== detail.questionCount ? <p role="alert">{t('homework.errors.noQuestions')}</p>
        : <HomeworkPlayer workId={workId} questions={issued.versions.map(toPublicQuestion)} />}
    </div>
  </>;
}
