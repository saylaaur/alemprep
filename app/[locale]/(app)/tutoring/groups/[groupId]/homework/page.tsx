import { randomUUID } from 'node:crypto';
import { getFormatter, getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageHeader } from '@/components/layout/PageHeader';
import { TutorForm } from '@/components/tutoring/TutorForm';
import { Link } from '@/i18n/routing';
import { getRequestAuth } from '@/lib/supabase/request-auth';
import { isTemporaryAuthError } from '@/lib/supabase/auth-errors';
import { isTutorPilotEnabled } from '@/lib/tutoring/access';
import { tutorLocale } from '@/lib/tutoring/contracts';
import { publishTutorHomework } from '@/lib/tutoring/homework-actions';
import { homeworkGroup } from '@/lib/tutoring/homework-contracts';

export const dynamic = 'force-dynamic';
const inputClass = 'h-11 w-full min-w-0 rounded-xl border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export default async function TutorGroupHomeworkPage({ params }: { params: Promise<{ locale: string; groupId: string }> }) {
  const { locale, groupId } = await params;
  if (!isTutorPilotEnabled() || !tutorLocale.safeParse(locale).success || !z.uuid().safeParse(groupId).success) notFound();
  setRequestLocale(locale);
  const [t, format, auth] = await Promise.all([getTranslations('tutoring'), getFormatter(), getRequestAuth()]);
  if (isTemporaryAuthError(auth.error)) throw new Error('Authentication is temporarily unavailable');
  if (!auth.user) notFound();
  const { data, error } = await auth.client.rpc('tutor_homework_group_v1', { target_group: groupId });
  if (error) throw new Error('Tutor homework group is temporarily unavailable');
  if (data === null) notFound();
  const group = homeworkGroup.parse(data);
  return <>
    <PageHeader title={t('homework.title')} subtitle={group.name} />
    <div className="mx-auto grid max-w-4xl gap-5 p-4 sm:p-6">
      <Link href="/tutoring" className="w-fit text-sm font-medium text-primary hover:underline">← {t('homework.backGroups')}</Link>
      {group.managed && <section className="rounded-2xl border bg-card p-5">
        <h2 className="mb-2 text-lg font-semibold">{t('homework.assign')}</h2>
        <p className="mb-4 text-sm text-muted-foreground">{t('homework.packHelp', { language: t(group.locale) })}</p>
        {group.topics.length > 0 ? <TutorForm action={publishTutorHomework} label={t('homework.publish')}>
          <input type="hidden" name="work_id" value={randomUUID()} />
          <input type="hidden" name="target_group" value={groupId} />
          <label className="grid gap-1 text-sm font-medium">{t('homework.workTitle')}
            <input className={inputClass} name="work_title" minLength={2} maxLength={100} required />
          </label>
          <label className="grid gap-1 text-sm font-medium" htmlFor="homework-topic">{t('homework.topic')}</label>
          <select className={inputClass} id="homework-topic" name="topic" defaultValue="" required>
            <option value="" disabled>{t('homework.choose')}</option>
            {group.topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.name} · {topic.questions}</option>)}
          </select>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm font-medium">{t('homework.questions')}
              <input className={inputClass} name="question_limit" type="number" min={1} max={10} defaultValue={3} required />
            </label>
            <label className="grid gap-1 text-sm font-medium">{t('homework.deadline')}
              <input className={inputClass} name="work_due_at" type="datetime-local" required />
            </label>
          </div>
        </TutorForm> : <p className="text-sm text-muted-foreground">{t('result.noQuestions')}</p>}
      </section>}
      {group.works.length === 0 ? <p className="rounded-2xl border bg-card p-5">{t('homework.empty')}</p>
        : <ul className="grid gap-3">{group.works.map((work) => <li key={work.id}>
          <Link href={{ pathname: '/tutoring/homework/[workId]', params: { workId: work.id } }}
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-5 hover:border-primary">
            <span className="min-w-0 break-words">
              <span className="block font-semibold">{work.title}</span>
              <span className="text-sm text-muted-foreground">{format.dateTime(new Date(work.dueAt), {
                dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Almaty',
              })}</span>
            </span>
            <span className="text-sm text-primary">{group.managed
              ? t('homework.progress', { submitted: work.submittedCount, total: work.recipientCount })
              : t(work.submitted ? 'homework.submitted' : 'homework.open')}</span>
          </Link>
        </li>)}</ul>}
    </div>
  </>;
}
