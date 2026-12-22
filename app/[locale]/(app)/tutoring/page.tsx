import type { ReactNode } from 'react';
import { CalendarDays, ExternalLink } from 'lucide-react';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound, redirect } from 'next/navigation';
import { PageHeader } from '@/components/layout/PageHeader';
import { TutorForm } from '@/components/tutoring/TutorForm';
import { TutorNotifications } from '@/components/tutoring/TutorNotifications';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/routing';
import { getRequestAuth } from '@/lib/supabase/request-auth';
import { isTemporaryAuthError } from '@/lib/supabase/auth-errors';
import { isTutorPilotEnabled } from '@/lib/tutoring/access';
import { cancelTutorLesson, createTutorGroup, recordTutorPayment, revokeTutorPayment, scheduleTutorLesson } from '@/lib/tutoring/actions';
import { tutorDashboard, tutorLocale } from '@/lib/tutoring/contracts';

export const dynamic = 'force-dynamic';

const control = 'h-11 w-full rounded-xl border border-border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const card = 'min-w-0 rounded-2xl border bg-card p-5 shadow-sm sm:p-6';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid min-w-0 gap-1.5 text-sm font-medium">{label}{children}</label>;
}

export default async function TutoringPage({ params }: { params: Promise<{ locale: string }> }) {
  const selectedLocale = tutorLocale.safeParse((await params).locale);
  if (!selectedLocale.success || !isTutorPilotEnabled()) notFound();
  const locale = selectedLocale.data;
  setRequestLocale(locale);
  const [t, format, auth] = await Promise.all([getTranslations('tutoring'), getFormatter(), getRequestAuth()]);
  if (!auth.user) {
    if (isTemporaryAuthError(auth.error)) throw new Error('Authentication is temporarily unavailable');
    redirect(`/${locale}/login?next=/${locale}/tutoring`);
  }
  const { data, error } = await auth.client.rpc('tutor_dashboard_v1');
  const dashboard = tutorDashboard.safeParse(data);
  const title = dashboard.data?.canTutor ? t('tutorTitle') : dashboard.data?.canOperate ? t('operatorTitle') : t('title');
  const formatDate = (value: string) => format.dateTime(new Date(value), {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Almaty',
  });
  const paymentInput = <input name="reference" className={control} required minLength={3} maxLength={80} autoComplete="off" />;
  const now = Date.now();

  return <>
    <PageHeader title={title} subtitle={t('timezone')} />
    <div className="mx-auto grid max-w-5xl gap-5 p-4 sm:p-6 lg:p-8">
      {error || !dashboard.success ? <p className={card} role="alert">{t('result.unavailable')}</p> : <>
        {dashboard.data.groups.some((group) => !group.managed) && <TutorNotifications locale={locale} />}
        {dashboard.data.groups.length === 0 && (dashboard.data.canTutor || !dashboard.data.canOperate) &&
          <p className={card}>{dashboard.data.canTutor ? t('noTutorGroups') : t('noGroups')}</p>}
        {dashboard.data.groups.map((group) => <section key={group.id} className={card}>
          <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="break-words text-xl font-semibold">{group.name}</h2>
              <p className="text-sm text-muted-foreground">{t(group.locale)}{group.managed && ` · ${t('seats', { used: group.occupied ?? 0, max: group.seats })}`}</p>
            </div>
            {group.accessUntil && <span className="text-sm text-muted-foreground">{t('accessUntil', { date: formatDate(group.accessUntil) })}</span>}
          </div>
          <div className="mb-5 flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link href={{ pathname: '/tutoring/groups/[groupId]/homework', params: { groupId: group.id } }}>
                {t('homework.title')}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={{ pathname: '/tutoring/groups/[groupId]/progress', params: { groupId: group.id } }}>
                {t(group.managed ? 'progress.groupTitle' : 'progress.personalTitle')}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={{ pathname: '/tutoring/groups/[groupId]/recordings', params: { groupId: group.id } }} prefetch={false}>
                {t('recording.title')}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={{ pathname: '/tutoring/groups/[groupId]/attendance', params: { groupId: group.id } }} prefetch={false}>
                {t(group.managed ? 'attendance.title' : 'attendance.personalTitle')}
              </Link>
            </Button>
            {group.managed && <Button asChild variant="outline">
              <Link href={{ pathname: '/tutoring/groups/[groupId]/boards', params: { groupId: group.id } }} prefetch={false}>
                {t('board.archive')}
              </Link>
            </Button>}
          </div>
          <h3 className="mb-2 flex items-center gap-2 font-medium"><CalendarDays className="size-4" aria-hidden />{t('schedule')}</h3>
          {group.lessons.length === 0 && <p className="text-sm text-muted-foreground">{t('noLessons')}</p>}
          <ul className="divide-y divide-border">
            {group.lessons.map((lesson) => <li key={lesson.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="break-words font-medium">{lesson.title}</p>
                <time dateTime={lesson.startsAt} className="text-sm text-muted-foreground">{formatDate(lesson.startsAt)}</time>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {lesson.canJoin
                  ? <Button asChild variant="outline" size="sm">
                    <a href={`/${locale}/tutoring/lessons/${lesson.id}/meet`} target="_blank" rel="noopener noreferrer">
                      {t('joinMeet')} <ExternalLink className="size-4" aria-hidden />
                    </a>
                  </Button>
                  : <p className="text-sm text-muted-foreground">{t('joinWindow')}</p>}
                {group.managed && <Button asChild variant="outline" size="sm">
                  <Link href={{ pathname: '/tutoring/lessons/[lessonId]/board', params: { lessonId: lesson.id } }} prefetch={false}>
                    {t('board.open')}
                  </Link>
                </Button>}
                {group.managed && Date.parse(lesson.startsAt) <= now && <Button asChild variant="outline" size="sm">
                  <Link href={{ pathname: '/tutoring/lessons/[lessonId]/attendance', params: { lessonId: lesson.id } }} prefetch={false}>
                    {t('attendance.mark')}
                  </Link>
                </Button>}
                {group.managed && <details className="rounded-xl px-2 py-1 text-sm">
                  <summary className="cursor-pointer">{t('cancelLesson')}</summary>
                  <div className="pt-2">
                    <TutorForm action={cancelTutorLesson} label={t('confirmCancel')} secondary>
                      <input type="hidden" name="target_lesson" value={lesson.id} />
                    </TutorForm>
                  </div>
                </details>}
              </div>
            </li>)}
          </ul>
          {group.managed && <details className="mt-4 border-t pt-3">
            <summary className="mb-3 w-fit cursor-pointer font-medium text-primary">{t('addLesson')}</summary>
            <TutorForm action={scheduleTutorLesson} label={t('addLesson')}>
              <input type="hidden" name="target_group" value={group.id} />
              <Field label={t('lessonTitle')}><input name="lesson_title" className={control} required minLength={2} maxLength={100} /></Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t('lessonTime')}><input name="lesson_start" type="datetime-local" className={control} required /></Field>
                <Field label={t('minutes')}><input name="duration_minutes" type="number" min={15} max={60} defaultValue={50} className={control} required /></Field>
              </div>
              <Field label={t('meetLink')}><input name="lesson_meet_url" type="url" className={control} placeholder="https://meet.google.com/abc-defg-hij" required /></Field>
            </TutorForm>
          </details>}
        </section>)}
        {dashboard.data.canTutor && <section className={card}>
          <h2 className="mb-3 text-xl font-semibold">{t('createGroup')}</h2>
          <TutorForm action={createTutorGroup} label={t('createGroup')}>
            <Field label={t('groupName')}><input name="group_name" className={control} required minLength={2} maxLength={80} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('language')}><select name="group_locale" defaultValue={locale} className={control}>
                <option value="ru">{t('ru')}</option><option value="kk">{t('kk')}</option>
              </select></Field>
              <Field label={t('capacity')}><input name="group_seats" type="number" min={1} max={20} defaultValue={12} className={control} required /></Field>
            </div>
          </TutorForm>
        </section>}
        {dashboard.data.canOperate && <section className={card}>
          <h2 className="mb-1 text-xl font-semibold">{t('payments')}</h2>
          <p className="mb-4 text-sm text-muted-foreground">{t('paymentsHelp')}</p>
          {dashboard.data.operatorGroups.length > 0
            ? <TutorForm action={recordTutorPayment} label={t('grant')}>
              <Field label={t('group')}><select name="target_group" className={control} required>
                <option value="">{t('chooseGroup')}</option>
                {dashboard.data.operatorGroups.map((group) => <option key={group.id} value={group.id}>
                  {group.name} · {t(group.locale)} · {group.id.slice(0, 8)}
                </option>)}
              </select></Field>
              <Field label={t('studentEmail')}><input name="student_email" type="email" className={control} required maxLength={254} /></Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t('reference')}>{paymentInput}</Field>
                <Field label={t('days')}><input name="days" type="number" min={1} max={90} defaultValue={30} className={control} required /></Field>
              </div>
            </TutorForm>
            : <p className="text-sm text-muted-foreground">{t('noTutorGroups')}</p>}
          <details className="mt-4 border-t pt-3">
            <summary className="mb-3 w-fit cursor-pointer font-medium">{t('revoke')}</summary>
            <p className="mb-3 text-sm text-muted-foreground">{t('revokeHelp')}</p>
            <TutorForm action={revokeTutorPayment} label={t('revoke')} secondary>
              <Field label={t('reference')}>{paymentInput}</Field>
            </TutorForm>
          </details>
        </section>}
      </>}
    </div>
  </>;
}
