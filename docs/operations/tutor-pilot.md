# Tutor pilot

## Stage and provision

Apply migrations through 0062 on an isolated Supabase project. In the matching AlemPrep deployment set the server environment variable `TUTOR_PILOT_ENABLED=true`. The entry point is `/ru/tutoring` or `/kk/tutoring`.

Tutors and operators first sign in through Google. A database administrator provisions their existing Auth user IDs in a trusted SQL session. School teacher status grants no tutor privileges.

```sql
insert into public.tutor_staff (user_id, role)
values ('<verified-tutor-user-uuid>', 'tutor'),
       ('<verified-operator-user-uuid>', 'operator')
on conflict do nothing;
```

Tutors create a group and schedule a lesson. The form interprets the time in Almaty. Students sign in once before the operator confirms access. The operator checks the receipt externally, then enters the payment reference and the verified account email. A retry with the same reference, student, group and duration returns the original grant. A new receipt renews access from the end of the current paid period. Withdrawal closes access for that receipt. Keep receipt amounts and reconciliation in the existing payment system.

Students can open Meet from ten minutes before the lesson starts, while the lesson and the student's paid period are active. The link is checked again on each click. Meeting organizers handle admission in Google Meet. Cancellation in AlemPrep closes its join link and the tutor handles any already-open meeting in Meet.

## Verify before inviting a real group

- Create two tutor groups in the isolated environment and confirm one learner can hold access to both. Keep school reporting enabled for the same learner during verification.
- Exercise the operator's confirmation and withdrawal forms, expiry, full groups, failed and repeated submissions, and a lesson link copied by a different account.
- Use `npm run test:db -- tests/db/tutor-pilot.test.ts` and `TUTOR_PILOT_ENABLED=true npm run test:e2e -- tests/e2e/tutor-pilot.spec.ts` against the existing local test harness.
- Compare the practice and teacher CSV performance on hosted staging against the previous synthetic workload using [the load instructions](school-pilot-rollout.md).

## Homework

Open a group's Homework page, choose an approved topic, set one to ten questions and an Almaty deadline, then publish. The publication fixes the group language, question versions and the learners whose access is active at that moment. The learner answers all questions and submits once. The tutor sees a row for each recipient with their submission date and score. Tutor homework does not write to the school practice report.

The group progress page combines attendance and homework for 7, 30 or 90 days. Attendance follows the lesson start time and keeps unmarked lessons separate from absences. Homework follows the date of issue, and scores sum earned and possible points for submitted work. Tutors can select an assignment in the same table to see each learner's submission status and score. The table includes active learners and former members with attendance or assigned work in the period. Learners with access see their own homework totals and their latest 30 assignments in the period. The combined report requires migration `0059`.

## Learner notifications

Learners with active access see notifications on My Lessons in Russian or Kazakh. The panel reads new homework as soon as it has been assigned and appears on the next refresh, within a minute while the tab is visible. A deadline reminder replaces the new assignment notice in the final 24 hours. Recently published work shows the new assignment notice first for up to 15 minutes or half the time to its deadline, whichever is shorter. Submitted and expired work disappears from the panel.

The lesson reminder appears when the 10-minute Meet join window opens and stays available until the lesson ends or is cancelled. The join action uses the same access-checked Meet link as the schedule. A learner can hide a notification across devices without hiding a later deadline reminder. These are in-app notifications and require no cron or external messaging setup.

### Telegram delivery

Learners who linked the bot in Settings receive lesson and homework reminders in the language of their profile. The lesson message uses the same 10-minute join window as the app. New assignments can be delivered for up to 30 minutes after publication. The deadline message goes out in the final 24 hours, with the same initial window for newly assigned work as in the app. The worker checks current access and skips finished or cancelled work. Telegram buttons go through AlemPrep and keep the destination through sign-in. Use Settings or `/stop` to unlink the bot.

1. Enable the tutoring pilot and configure the deployment with the [existing Telegram bot variables](books-and-reminders.md) and a dedicated random `TUTOR_TELEGRAM_CRON_SECRET` of at least 32 characters. Set `NEXT_PUBLIC_SITE_URL` to the learner-facing HTTPS origin.
2. In the matching Supabase project's Vault, set `tutor_telegram_origin` to that origin without a trailing slash and `tutor_telegram_cron_secret` to the same credential. For a protected Vercel Preview, also set `tutor_telegram_vercel_bypass` to an automation secret scoped to the staging project. Run [the scheduling SQL](../../supabase/snippets/tutor-telegram-cron.sql) as the project administrator. The named job runs every minute.
3. Check the job status in Supabase Cron and the aggregate worker response. To pause delivery, disable the `alemprep-tutor-telegram` job. Restrict database logins because pg_net carries the scheduler credential while the HTTP request is queued.

Each notification is claimed once per learner and event. An explicit Telegram rate limit can be retried up to five attempts within the delivery window. An interrupted or ambiguous send stays claimed because a subsequent attempt could duplicate a message that Telegram already delivered. Staging's browser suite invokes the worker with linked synthetic pupils and captures the Bot API payload in the runner.

## Lesson board

Open the board from an upcoming lesson. Use the pen or eraser, then open the presentation tab. In Google Meet, share that tab and keep drawing in the editor in the same browser profile. The presentation tab displays the board and updates while you draw. Tutors can reopen saved boards from the group archive after the lesson. The editor autosaves between strokes and provides a manual save button. A stale tab asks the tutor to reopen the saved state before continuing.

## Lesson recordings

In the group's Recordings page, open a finished lesson and upload an MP4, WebM or MOV. MP4 with H.264 is the recommended format for playback across browsers. The browser uploads directly to the private Storage bucket. To resume an interrupted upload, select the same file again. Publish after the file has fully arrived, or retry publication on the lesson page. The tutor can remove the recording.

The app limit is 50 MiB by default. Set `TUTOR_RECORDING_MAX_MIB` only within the Storage project's supported file limit. A learner needs active access to the exact group when requesting a playback URL. Already issued playback URLs work until their short expiry. No public bucket access is available.

## Lesson attendance

From a started lesson, open its attendance form. The roster is based on who had group access at the scheduled start and is fixed when the tutor first saves a mark. Tutors can correct marks from the group's attendance history after class. Pupils see their own history while they have access. An empty mark means that the tutor has yet to record attendance. Attendance is recorded manually in AlemPrep.

Run `TUTOR_PILOT_ENABLED=true npm run test:e2e -- tests/e2e/tutor-*.spec.ts` on localhost with Supabase Storage enabled. The School pilot staging workflow can run the same tutor scenarios on a build started by the runner and connected to the dedicated Frankfurt Supabase project. Select the `tutor_smoke` option when dispatching the workflow from the staging branch. It uses synthetic accounts and retains one bilingual synthetic topic for later checks.
