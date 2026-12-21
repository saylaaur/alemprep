# Tutor pilot

## Stage and provision

Apply migrations through 0053 on an isolated Supabase project. In the matching AlemPrep deployment set the server environment variable `TUTOR_PILOT_ENABLED=true`. The entry point is `/ru/tutoring` or `/kk/tutoring`.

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

The first version covers access by confirmed payment, scheduling and Meet. Homework, tutor progress reports, a whiteboard and recordings are the following implementation steps.
