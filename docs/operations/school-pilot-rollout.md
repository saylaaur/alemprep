# School pilot backend and rollout plan

Prepare AlemPrep for 10,000 enrolled students and 1,000 simultaneously active practice sessions. Start the school rollout in waves of 500–1,000. The critical path is Google sign-in, a class invitation, first practice, a confirmed answer, and the teacher report. Test the path in Kazakh and Russian with a separate synthetic school. Before students use the hosted environment, confirm the hosting decision, the school’s data arrangements, and the operator who can pause the launch.

## Implementation and verification

1. **Class access and first practice.** Use the existing school, group, and teacher bindings. Confirm class locale, published first topic, and a named school coordinator. Open an invitation as a guest, preserve the topic through sign-in, join, finish onboarding, and submit one answer. Refresh and check the same confirmed answer in the learner view and teacher report. Run `tests/e2e/pilot-cabinet.spec.ts` and the school-access and state-recovery DB tests. Repeat with one teacher and one learner from each school before opening the first class.
2. **Recovery.** Drop the response after the server saves a join or answer. Confirm that retrying the same request keeps one membership or one attempt. Verify an expired invitation shows the next action. Check that an Auth outage is distinguishable from an expired session. Confirm users outside a class cannot see its report or download its CSV. Use `tests/e2e/trusted-practice.spec.ts` and the existing DB fixtures for the failure cases.
3. **Reduce practice startup work.** Measure the protected practice page and server actions independently. Share the verified Auth lookup across the app shell and the practice page during one server render. Keep the proxy check, server action checks, and database authorization in place. Compare the same synthetic load before and after.
4. **Capacity.** Run `100`, `500`, and `1,000` student practice with matching seed data and launch windows for baseline and candidate. Exercise the teacher report during practice. Capture page and action p95, confirmations, stored attempts, and failures by step. Separately run 1,000 invitation joins spread across 40 classes. Record machine, app commit, flags, and the local database configuration so the result can be repeated. Repeat the passing configuration against an isolated hosted staging stack before using it to size the live pilot.
5. **Release evidence.** Run typecheck, lint, unit, build, DB, and focused browser suites. Verify content coverage and school bindings using the read-only operator checks in [Releases and recovery](releases.md). Check the hosted app and database versions together. Record the app compute region, database region and connection limits, exact Google callback URL, and operator access. Practise a restore to an isolated database and record which app deployment can be rolled back without changing existing student records.

## Reproduce local capacity checks

Follow [local setup](../development/setup.md) and start a dedicated synthetic Supabase stack. Run `npm run pilot:stage` in one terminal. This builds the app and serves it in production mode on `127.0.0.1:3104` with the trusted learning and pilot flags. Leave real school data out of the test database. Use a machine with Chrome installed for the browser probe.

Run a smoke check, the planned launch, and the synchronized stress case from a second terminal. Run one load test at a time so they do not compete for the database or CPU.

```sh
PILOT_LOAD_STUDENTS=10 npm run pilot:load
PILOT_LOAD_STUDENTS=500 npm run pilot:load
PILOT_LOAD_STUDENTS=1000 npm run pilot:load
PILOT_LOAD_STUDENTS=1000 PILOT_LOAD_ENROLLED=10000 PILOT_LOAD_SCENARIO=concurrent npm run pilot:load
PILOT_LOAD_STUDENTS=1000 PILOT_LOAD_SCENARIO=burst npm run pilot:load
```

The concurrent scenario holds all opened practice sessions until every simulated learner has reached the first problem or recorded a start failure. It then leaves the sessions open for 15 seconds before spreading answer submissions across the same launch window. To pass, all 1,000 must be open together, at least 99% must finish review, attempts must reconcile with no duplicates, and all 40 teacher CSVs must agree with their own class. The burst scenario measures a separate workload where everyone opens the page within three seconds.

The runner prints aggregate timing, errors, and persisted attempt counts. Exit status `2` means the run missed the capacity or correctness gate. Use `PILOT_LOAD_PORT` on both commands to compare a baseline and candidate. Set `PILOT_LOAD_WINDOW_SECONDS` to measure a specific launch window. Run the [recovery suites](../development/setup.md#checks) separately from load. The load run starts with established synthetic accounts. The first-use rehearsal must also cover fresh Google sign-in on the school network.

## Launch sequence

| Wave | Who starts | Gate before the next wave |
| --- | --- | --- |
| Rehearsal | One teacher and one learner per school | Learner joins and saves an answer. Teacher sees it in the correct class and exports the same aggregate. |
| First class | One scheduled class of roughly 25–35 learners | At least 95% of learners who start can finish the first answer during the session. Investigate every reported missing answer before adding a class. |
| 500 learners | Start by class on an agreed timetable | Staging shows at least 99% of scheduled synthetic flows complete, no duplicate memberships or confirmed attempts, and zero cross-class report access. Start the subsequent waves only while teacher reporting and saves remain healthy. |
| 1,000 learners | Continue in staggered classes | Pass the same staging gate with 1,000 learners and the intended launch pacing. Use the 1,000-in-three-seconds test as the synchronized-start stress case. |

Confirm classroom devices can complete the Google sign-in flow on the school network. Prepare invitations just before the scheduled session. An invite supports up to 100 joins and lasts up to 72 hours. Keep the invitation and identifiable roster with authorised school staff.

The school coordinator confirms the timetable, teacher accounts, class names and languages. The AlemPrep operator uses the [school and class setup instructions](../product/school-pilot.md#first-use), records the deployment and database versions, and owns the pause or rollback decision. Use stable operation IDs when retrying school provisioning. A school and its first class should be rehearsed before opening its other invitations.

## Monitor and recover

- During launch, track availability, Auth errors and throttling, join and answer confirmations, database connections, and teacher report latency. Distinguish learners who registered, joined, and completed their first answer. Repeated submissions do not count as additional completed work.
- Pause the next class if recent staging or live saves fall below 99%, reports stop refreshing, or students see repeated authentication errors. Investigate using the deployment, the failing step, and an aggregate time window. Have the coordinator keep the current class on its planned lesson while the operator resolves the outage.
- If a rollout exposes another class’s records or creates duplicate confirmed attempts, pause invitations and secure the affected route before resuming. Recover through the approved application rollback or tested database procedure. Leave existing attempts intact and reconcile them by confirmation and membership after recovery.
- Keep school exports and backups private. Follow the school’s agreed access, retention, and deletion rules before importing its roster. Share only aggregate launch results outside the authorised team.
- A synthetic restore on December 10, 2026 recovered a teacher binding, two class memberships, one invitation use and its join receipt, and one confirmed practice attempt. The restored database still restricted the privileged commit RPC. The archive excluded active Auth sessions. The hosted backup policy and hosted recovery rehearsal are separate launch checks.

## Capacity evidence

| Synthetic local test | Result |
| --- | --- |
| Staggered practice, 500 starting over 30 seconds | 500 confirmed, zero duplicate attempts |
| Staggered practice, 1,000 starting over 50 seconds | 1,000 confirmed, zero duplicate attempts |
| Invitation joins, 1,000 starting over 20 seconds across 40 classes | 1,000 saved memberships, zero duplicates |
| Synchronized practice, 1,000 starting within 3 seconds | 595 confirmed in the first run and 593 in the repeat. Timeouts concentrated on page load and session issuance. |

On December 10, 2026, the same production-mode local ramp with the request-scoped Auth lookup confirmed 500 of 500 in the two-second burst, up from 495 of 500 on the fresh baseline. Page p95 moved from 7.8 to 6.6 seconds. In the three-second 1,000-learner burst, confirmations moved from 594 to 602. Both candidate tests recorded zero duplicate attempts. The synchronized 1,000-learner run still misses the launch gate.

The final checked-in runner split 1,000 students into 40 classes and reconciled each class report against persisted attempts. With starts spread over 50 seconds, 1,000 answers were saved and reviewed, all 40 reports matched, and there were zero errors or duplicates. The same runner saved 806 answers when the start window was shortened to 10 seconds. All 40 reports still matched the saved attempts. Keep the school launch staggered by class.

After the proxy switched to verifying signed sessions locally on asymmetric keys, the production-mode local build passed the concurrent scenario with 10,000 enrolled students. All 1,000 practice sessions were open together, all 1,000 saved and completed review, all 40 class reports matched, and there were zero errors or duplicates. The starts were spread over 50 seconds. Local page p95 was 46 ms, answer submission p95 was 26 ms, and teacher CSV p95 was 45 ms.

The follow-up with the single account-context query and cached topic metadata passed both the 100- and 1,000-concurrent local runs on December 11, 2026, against 10,000 enrollments. In the 1,000-student run, all 1,000 completed and all 40 reports matched. There were zero errors or duplicates. Local p95 was 26 ms for the page, 22 ms for answer submission, and 26 ms for teacher CSV. Two earlier local repetitions had connection closures and completed 62 and 112 flows. The latest hosted preview has the follow-up changes. Its 1,000-student capacity gate is pending on the target hosting configuration.

With shared question-catalog reads and migration 0048, a fresh production-mode local run again held 1,000 simultaneous practice sessions with 10,000 enrolled and starts spread over 50 seconds. All 1,000 answers were saved and reviewed, the 40 class reports matched, and there were zero duplicate attempts. Local p95 was 31 ms for the page, 21 ms for submission, and 42 ms for teacher CSV. An earlier run of the same revision lost local Auth connections and completed 298 flows. The hosted staging database accepted migration 0048. Benchmark the app and database together on the intended host before using these figures to size the school rollout.

The local candidate passed typecheck, lint, the production build, 1,394 unit tests, 168 database tests, six migration checks on rerun, and 24 browser tests covering the student and teacher flows.

These figures come from synthetic load runs on a single machine. Use the staggered schedule for the school pilot until the hosted staging test measures the agreed launch pattern. Record the final hosting, production release, and school rehearsal evidence in the private operator record.
