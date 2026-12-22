import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageHeader } from '@/components/layout/PageHeader';
import { Link } from '@/i18n/routing';
import { getRequestAuth } from '@/lib/supabase/request-auth';
import { isTemporaryAuthError } from '@/lib/supabase/auth-errors';
import { isTutorPilotEnabled } from '@/lib/tutoring/access';
import { tutorLocale } from '@/lib/tutoring/contracts';
import { progressPeriods, tutorProgress } from '@/lib/tutoring/progress';

export const dynamic = 'force-dynamic';

export default async function TutorProgressPage({ params, searchParams }: {
  params: Promise<{ locale: string; groupId: string }>;
  searchParams: Promise<{ days?: string | string[]; work?: string | string[] }>;
}) {
  const { locale, groupId } = await params;
  if (!isTutorPilotEnabled() || !tutorLocale.safeParse(locale).success || !z.uuid().safeParse(groupId).success) notFound();
  setRequestLocale(locale);
  const requested = await searchParams;
  const days = progressPeriods.find((period) => String(period) === requested.days) ?? 30;
  const selectedWork = z.uuid().safeParse(requested.work);
  const [t, format, auth] = await Promise.all([getTranslations('tutoring'), getFormatter(), getRequestAuth()]);
  if (isTemporaryAuthError(auth.error)) throw new Error('Authentication is temporarily unavailable');
  if (!auth.user) notFound();
  const { data, error } = await auth.client.rpc('tutor_group_progress_v1', {
    target_group: groupId, period_days: days, target_homework: selectedWork.data ?? null,
  });
  if (error) throw new Error('Tutor progress is temporarily unavailable');
  if (data === null) notFound();
  const report = tutorProgress.parse(data);
  const date = (value: string) => format.dateTime(new Date(value), {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Almaty',
  });
  const score = (points: number, possible: number) => possible > 0
    ? t('progress.scoreValue', { points, possible }) : '—';
  const workId = report.managed ? report.selectedWorkId : null;
  const summary = [
    { label: t('progress.submitted'), value: t('progress.submittedOf', { submitted: report.totals.submitted, assigned: report.totals.assigned }) },
    { label: t('progress.pending'), value: format.number(report.totals.pending) },
    { label: t('progress.overdue'), value: format.number(report.totals.overdue) },
    { label: t('progress.points'), value: score(report.totals.points, report.totals.possible) },
  ];

  return <>
    <PageHeader title={t(report.managed ? 'progress.groupTitle' : 'progress.personalTitle')} subtitle={report.name} />
    <div className="mx-auto grid max-w-5xl gap-5 p-4 sm:p-6">
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm font-medium text-primary">
        <Link href={{ pathname: '/tutoring/groups/[groupId]/homework', params: { groupId } }} className="hover:underline">
          ← {t('homework.title')}
        </Link>
        {report.managed && <Link href={{ pathname: '/tutoring/groups/[groupId]/attendance', params: { groupId } }}
          prefetch={false} className="hover:underline">{t('progress.attendanceJournal')}</Link>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav className="flex flex-wrap gap-1 rounded-full border bg-card p-1" aria-label={t('progress.period')}>
          {progressPeriods.map((period) => <Link
            key={period}
            href={{ pathname: '/tutoring/groups/[groupId]/progress', params: { groupId },
              query: { days: String(period), ...(workId ? { work: workId } : {}) } }}
            prefetch={false}
            aria-current={period === days ? 'page' : undefined}
            className={period === days
              ? 'rounded-full bg-primary px-3 py-2 text-sm font-medium text-primary-foreground'
              : 'rounded-full px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-foreground'}
          >{t('progress.days', { days: period })}</Link>)}
        </nav>
        <form method="get">
          <input type="hidden" name="days" value={days} />
          {workId && <input type="hidden" name="work" value={workId} />}
          <button type="submit" className="rounded-full border bg-card px-3 py-2 text-sm font-medium hover:bg-accent">
            {t('progress.refresh')}
          </button>
        </form>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {summary.map(({ label, value }) => <div key={label} className="rounded-2xl border bg-card p-4">
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
        </div>)}
      </dl>
      <p className="text-sm text-muted-foreground">{t(report.managed ? 'progress.groupHelp' : 'progress.personalHelp', { days })}</p>
      {report.managed ? <section className="rounded-2xl border bg-card p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">{t('progress.roster')}</h2>
          {report.workOptions.length > 0 && <form method="get" className="flex w-full flex-wrap items-end gap-2 sm:w-auto">
            <input type="hidden" name="days" value={days} />
            <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium text-muted-foreground">
              {t('progress.chooseWork')}
              <select key={workId ?? ''} name="work" defaultValue={workId ?? ''}
                className="h-10 w-full rounded-xl border bg-background px-2 text-sm text-foreground sm:max-w-60">
                <option value="">{t('progress.allWorks')}</option>
                {report.workOptions.map((work) => <option key={work.id} value={work.id}>
                  {work.title} · {format.dateTime(new Date(work.dueAt), { dateStyle: 'short', timeZone: 'Asia/Almaty' })}
                </option>)}
              </select>
            </label>
            <button type="submit" className="h-10 rounded-xl border bg-background px-3 text-sm font-medium hover:bg-accent">
              {t('progress.applyWork')}
            </button>
          </form>}
        </div>
        {report.students.length === 0 ? <p className="text-sm text-muted-foreground">{t('progress.noStudents')}</p>
          : <table className="w-full table-fixed text-left text-xs sm:text-sm">
            <thead className="text-muted-foreground">
              <tr>
                <th scope="col" className="w-[29%] break-words py-2 pr-2">{t('homework.student')}</th>
                <th scope="col" className="w-[35%] break-words py-2 pr-2">{t('attendance.title')}</th>
                <th scope="col" className="break-words py-2">{t('homework.title')}</th>
              </tr>
            </thead>
            <tbody>{report.students.map((student) => <tr key={student.id} className="border-t align-top">
              <th scope="row" className="break-words py-3 pr-2 font-medium">
                {student.name || t('homework.studentFallback', { id: student.id.slice(0, 8) })}
                {!student.active && <span className="mt-1 block text-xs font-normal text-muted-foreground">{t('progress.inactive')}</span>}
              </th>
              <td className="space-y-1 break-words py-3 pr-2">
                {student.attendance.present + student.attendance.absent + student.attendance.unmarked === 0
                  ? <span className="text-muted-foreground">{t('progress.noLessons')}</span>
                  : <>
                    <span className="block">{t('progress.attended', { count: student.attendance.present })}</span>
                    <span className="block text-muted-foreground">{t('progress.missed', { count: student.attendance.absent })}</span>
                    {student.attendance.unmarked > 0 && <span className="block text-muted-foreground">
                      {t('progress.unmarked', { count: student.attendance.unmarked })}
                    </span>}
                  </>}
              </td>
              <td className="space-y-1 break-words py-3">
                {student.selectedResult ? <>
                  <span className="block">{t(`progress.status.${student.selectedResult.status}`)}</span>
                  {student.selectedResult.points !== null && student.selectedResult.possible !== null && <span className="block font-medium tabular-nums">
                    {score(student.selectedResult.points, student.selectedResult.possible)}
                  </span>}
                </> : <>
                  <span className="block">{t('progress.rowSubmitted', { submitted: student.submitted, assigned: student.assigned })}</span>
                  {student.possible > 0 && <span className="block font-medium tabular-nums">{score(student.points, student.possible)}</span>}
                  {student.overdue > 0 && <span className="block text-xs font-medium text-destructive">
                    {t('progress.rowOverdue', { count: student.overdue })}
                  </span>}
                </>}
              </td>
            </tr>)}</tbody>
          </table>}
      </section> : <section className="rounded-2xl border bg-card p-4 sm:p-5">
        <h2 className="mb-3 font-semibold">{t('progress.history')}</h2>
        {report.history.length === 0 ? <p className="text-sm text-muted-foreground">{t('progress.noHomework')}</p>
          : <ul className="divide-y">{report.history.map((work) => <li key={work.id}>
            <Link href={{ pathname: '/tutoring/homework/[workId]', params: { workId: work.id } }} prefetch={false}
              className="flex flex-wrap items-center justify-between gap-3 py-3 hover:text-primary">
              <span className="min-w-0 break-words">
                <span className="block font-medium">{work.title}</span>
                <span className="text-xs text-muted-foreground">{date(work.dueAt)}</span>
              </span>
              <span className="text-sm">{t(`progress.status.${work.status}`)}
                {work.points !== null && work.possible !== null && ` · ${score(work.points, work.possible)}`}
              </span>
            </Link>
          </li>)}</ul>}
      </section>}
      <p className="text-xs text-muted-foreground">{t('progress.measuredAt', { time: date(report.measuredAt) })}</p>
    </div>
  </>;
}
