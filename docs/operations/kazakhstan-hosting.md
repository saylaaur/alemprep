# Kazakhstan hosting for the school pilot

December 10, 2026

## Decision

Use **PS Cloud in Almaty** for the school-data environment. Run the existing Next.js app and self-hosted Supabase on two private-network VMs, with Kazakhstan storage for backups. Keep PostgreSQL private. Route the browser-facing Auth and Data APIs through an HTTPS gateway with separate public and administrative access. This keeps the current Auth, migrations, RLS, and server-confirmed attempts while changing where they run. [PS Cloud infrastructure](https://docs.ps.kz/ru/cloud/cloud-server) · [Supabase self-hosting](https://supabase.com/docs/guides/self-hosting)

Use an initial quote of 2–4 vCPU and 4–8 GB RAM for the app, and 4 vCPU, 8–16 GB RAM, and 80+ GB SSD for Supabase. Change these provisional sizes after the 1,000-student run. Request a quote for both VMs, private networking, the app’s public IP, storage, backups, and applicable taxes. PS Cloud prices these components separately. Kazteleport is the fallback if it offers a better school agreement. Its published 4-vCPU, 8-GB RAM, 20-GB tier lists ₸30,369/month before any separately priced items. [PS Cloud billing](https://docs.ps.kz/ru/cloud/cloud-server/concepts-faq/resource-usage-billing) · [Kazteleport pricing](https://kazteleport.kz/services/oblachnye-servisy/paas-services/)

Article 12 of Kazakhstan’s Law on Personal Data and Their Protection requires personal-data storage in Kazakhstan. Review Article 16 separately for transfers outside the country, including the school’s OAuth, support and monitoring arrangements. Agree who owns and operates the database, and document how students’ data and backups are retained and deleted before enrolling real students. [Official law text, Articles 12 and 16](https://old.adilet.zan.kz/rus/docs/Z1300000094)

A synthetic pilot and teacher walkthrough can run in Frankfurt while the Kazakhstan stack is being prepared. For a live school pilot, arrange Kazakhstan storage before collecting identifiable learner records, including account identifiers, class membership and linked attempts. Resize that infrastructure after the pilot once usage and funding are clearer.

## Staging and cutover

1. Test the Vercel and Supabase deployment in Frankfurt using only synthetic accounts. The existing hosted database is also in Frankfurt. Keep this temporary staging project isolated from the existing project, report its workload and results separately, and leave the live site on its current release. Vercel and managed Supabase do not list a Kazakhstan compute region. [Vercel regions](https://vercel.com/docs/regions) · [Supabase regions](https://supabase.com/docs/guides/platform/regions)
2. Provision a Kazakhstan synthetic staging stack on the selected provider. Use the official Supabase Docker Compose stack and the same PostgreSQL major version as the application. Apply migrations from a clean checkout, set staging-specific Auth keys and OAuth redirect URLs, and verify same-region backups and a restore. [Supabase Docker guide](https://supabase.com/docs/guides/self-hosting/docker)
3. Repeat the 1,000-student load run on Kazakhstan staging with starts spread over at least 50 seconds. Require at least 99% of the synthetic flows to complete, zero duplicate attempts, matching teacher reports for all 40 classes, and correct denial of cross-class access. Run a separate teacher and student rehearsal for first sign-in on a school network. [Pilot rollout and gates](school-pilot-rollout.md)
4. Before any approved data move, inventory accounts, attempts, Auth settings, storage, backlogs, and integrations. Rehearse with a synthetic copy, verify roles and restored results, prepare a rollback window, and agree how to handle any existing school data. Set the final callback and rotate deployment credentials during cutover. Keep live school enrollment on hold until the Kazakhstan rehearsal and school approval are recorded.

## Frankfurt staging results

On December 10, 2026, the protected Vercel preview used a separate managed Supabase project with all 46 migrations applied. The 10-student smoke passed, with 10 confirmed attempts, 10 completed reviews, and an exact teacher CSV count. This used synthetic password sessions. School Google sign-in still needs a rehearsal.

The 1,000-student run spread starts over 50 seconds. It recorded zero confirmed attempts and zero completed reviews. The initial practice page returned 783 HTTP 503s and another 42 transport errors. Eleven teacher CSV requests returned an unexpected response and one had a transport error. During the run, Supabase Auth logged 637 GET failures involving cancellations and 139 request timeouts. A sample of 50 Vercel 503s came from middleware and all 50 requests passed the web application firewall. [GitHub Actions run](https://github.com/saylaaur/alemprep/actions/runs/48611588182)

The next Frankfurt preview used signed-token verification in its proxy. The 10-student smoke passed. The 1,000-student concurrency run loaded all 10,000 enrollments and still recorded zero confirmed attempts. The provider logged 1,819 Data API HTTP 504s in the benchmark window. Profile reads, teacher-group lookups, and topic metadata accounted for most of those timeouts. The temporary preview credential was revoked and the test accounts were removed. [Second GitHub Actions run](https://github.com/saylaaur/alemprep/actions/runs/48619109083)

The follow-up combines the current profile and teacher access into one authorized query and shares short-lived topic metadata reads within each server instance. The Kazakhstan rehearsal should use that revision, measure Auth and Data API separately, and run the 100-, 500-, and 1,000-student gates before releasing to schools.
