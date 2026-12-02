# Cloudflare Workers Free migration — staging prototype

**Status:** Draft PR #46. The dedicated Cloudflare staging Worker is deployed and health-checked. Production API, frontend Worker, main branch, and production database schema remain unchanged.

## Included in the staging branch
- Worker-native liveness/readiness, Supabase Auth login/refresh/logout, and minimal authenticated profile route.
- Organization/vehicle operations, membership routes, mobile device enrollment/listing, location ingestion/latest/history, trips, trip route and stops using staged authenticated Supabase RPCs.
- Hardware GPS tracker enrollment, one-time bearer credential, credential rotation/revocation, JSON HTTPS ingestion, GT06 heartbeat and HTTPS GT06/NMEA adapters.
- Alerts API and rules, acknowledge/resolve actions, speed-limit and geofence evaluation, tamper and offline/recovery events.
- Flutter live-location client polls REST latest-location every 10 seconds (no Socket.IO dependency); alert tab refreshes every 30 seconds while open.
- Flutter UI for alerts and rule creation; GPS hardware enrollment (JSON/GT06/NMEA), tracker credential rotation and revocation.
- Tracker secret is shown once; server stores its hash. Never commit credentials.
- Worker uses Cloudflare Workers APIs, no Containers. Config has no secrets.

## Validation
- Cloudflare Worker validation CI: **49 Node tests passed** and Wrangler deploy dry-run succeeded on commit 70fb08db.
- Validation CI started again for subsequent Flutter tracker UI commit 11883345; Android/iOS/smoke checks were still pending at this note's time.
- SQL RPC migrations were inspected/tested in rollback-only transactions against Supabase; no persistent schema changes were made by that test.
- CI smoke check targets current legacy Render API as a baseline; it is not evidence Cloudflare Worker deployment/production test.

## Remaining before production cutover
- Configure Worker vars/secrets: SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, and service-role secret used by server-side ingestion RPCs. Configure only in Cloudflare dashboard; do not commit.
- Apply/verify staged Supabase migrations in dedicated staging, then production with backup/rollback plan.
- Deploy Worker and run authenticated integration tests against staging.
- Raw TCP GPS hardware reception requires a separate gateway; Worker HTTPS adapter is not a TCP listener.
- Review/complete admin console, push notifications and monitoring; validate all API endpoints and UI contracts.
- Verify Flutter builds/tests on Android/iOS and complete security review before merging/replacing production endpoint.


## Cloudflare Git build status (PR branch)
- The Cloudflare Git builds attached to PR #46 failed for the existing `darb-gps`, `darb-gps-web-2026`, and `darb-gps-new` services; the `darb-gps-free-api` native Worker was not deployed through those services.
- Dashboard logs are account-protected; this session cannot retrieve the failure details. Links: `darb-gps` https://dash.cloudflare.com/2e1e8539dff6ddbc2308ef63cbefd3ad/workers/services/view/darb-gps/production/builds/b426524e-3ce7-42c9-b2c4-817ef7ba8cd4 ; `darb-gps-web-2026` https://dash.cloudflare.com/2e1e8539dff6ddbc2308ef63cbefd3ad/workers/services/view/darb-gps-web-2026/production/builds/5b07dd32-ad20-4429-9737-7fb85eaecb13 ; `darb-gps-new` https://dash.cloudflare.com/2e1e8539dff6ddbc2308ef63cbefd3ad/workers/services/view/darb-gps-new/production/builds/bd5e9422-f7b8-47f7-81e3-07e642fda32f .
- These are build failures, not successful deployments; the staging PR does not change the production Flutter API URL or merge to `main`.

## Free-tier constraints and caveats
- Readiness confirms required config values exist, not live Supabase connectivity.
- Realtime fan-out is replaced by 10-second polling; update latency and request volume differ.
- No Worker deployment or production DB schema change has been performed by this migration work.


## Verified continuation status — 2026-11-28

- Cloudflare staging Worker: `https://darb-gps-free-api-staging.tadjojo.workers.dev`.
- GitHub Actions deployment run: [46177765247](https://github.com/tadjojo/Darb-gps/actions/runs/46177765247) — successful.
- Worker liveness and configuration checks passed. The `/api/v1/health/database` probe successfully reached the Supabase REST API using the server-side service-role secret; the secret is not returned to clients or printed in logs.
- Worker test suite: 67 passed, 0 failed.
- Flutter Android CI: successful; three debug APK ABI artifacts uploaded in [run 46177769827](https://github.com/tadjojo/Darb-gps/actions/runs/46177769827).
- Flutter iOS simulator CI: successful; unsigned simulator app artifact uploaded in [run 46177769905](https://github.com/tadjojo/Darb-gps/actions/runs/46177769905).
- The linked Supabase account currently lists one project, `Darb-gps` (`xeycefzktjhnrgkcxhvx`), and no development branches.
- Read-only inspection of the live migration history shows it currently ends at `20261123152232_add_gps_device_protocol_profiles`. The Cloudflare RPC migrations dated 2026-11-25 and 2026-11-26 remain absent from live migration history. A read-only catalog query also returned no `darb_api_*` RPC functions.
- The staged SQL definitions were statically reviewed: all inspected functions declare a fixed search_path. Functions that intentionally authenticate hardware credentials or execute trigger/helper work do not all use `auth.uid()`; their credential checks, execute grants, and role boundaries still require isolated database integration review before rollout.
- **Hard gate:** Do not apply these migrations to the live `Darb-gps` database. A separate Supabase development branch/project is required to validate the RPC schema end-to-end. No branch currently exists. Supabase quoted branch compute at USD 0.01344/hour; no branch was created and no cost was incurred.
- The Flutter app default API endpoint remains the existing `darb-gps-new` hostname. Do not change it to staging or production until authenticated end-to-end tests pass.
- PR #46 remains open and Draft; do not merge it or change production without explicit approval.

## Next safe action

Create an isolated Supabase development branch only after the user explicitly approves the quoted hourly cost. Apply the staged migrations to that branch, run the RPC permission/tenant-isolation integration suite, then configure the staging Worker to use the branch credentials and run Flutter-to-Worker end-to-end tests. Delete the temporary branch after validation if ongoing compute is not required.


## Free-only continuation — 2026-11-28

- User selected a zero-additional-cost approach. No Supabase paid branch or other paid resource will be created.
- The staging branch now includes `test/supabase-migration-security.test.mjs`, a static guardrail over every staged SQL migration. It checks that each detected `SECURITY DEFINER` function pins `search_path` and has an explicit `REVOKE ALL ON FUNCTION ... FROM PUBLIC` statement, and that the expected RPC groups are present.
- Worker validation run [46178968917](https://github.com/tadjojo/Darb-gps/actions/runs/46178968917) passed: **70 tests passed, 0 failed**, and Wrangler dry-run validation succeeded.
- This is static SQL guardrail coverage plus Worker mock/unit tests; it is not a live PostgreSQL execution test. The repository currently has no `supabase/config.toml` or complete baseline schema migrations, so a clean-room Supabase CLI database cannot yet be recreated solely from the checked-in migration history. Do not claim full local database integration until that baseline is supplied or reconstructed safely.
- The live Supabase project remains read-only and unchanged. Production schema migrations, PR merge, main branch, frontend Worker, and Flutter production API base remain untouched.
- **Next free-only engineering step:** reconstruct a reproducible local Supabase/Postgres test baseline from the existing schema definition and role/function dependencies, then run all staged migrations and authorization/tenant-isolation scenarios against that disposable local database. Use only ephemeral CI containers/local Docker; no paid branch, no production writes.


## Disposable PostgreSQL integration harness — 2026-11-28

- Added `.github/workflows/postgres-rpc-integration.yml`: a GitHub Actions PostgreSQL 16 service container; no Supabase branch, external database, production connection, or paid hosting is used.
- Added `test/fixtures/postgres-base-schema.sql`: minimal synthetic DARB schema and auth.uid() shim. It contains no copied production records and is created afresh for each CI run.
- Added `test/fixtures/rpc-integration.sql`: end-to-end SQL assertions for organization/vehicle provisioning, tenant membership, mobile device enrollment, location ingest and duplicate-event idempotency, speed alert generation, organization listing, viewer write denial, and RPC grants.
- The first harness attempt exposed an escaped shell-variable expansion in the workflow; corrected in commit `ac542129727bd77112ec318fb765c9f6d139785a`. Its rerun is tracked at [run 46179307503](https://github.com/tadjojo/Darb-gps/actions/runs/46179307503).
- The fixture is intentionally a focused synthetic schema, not a complete Supabase Auth/PostgREST clone. Passing this workflow will prove the staged SQL executes and the covered PostgreSQL RPC flows work on PostgreSQL 16; it will not replace final Supabase platform integration testing.

- **Verified pass:** [PostgreSQL integration run 46179307503](https://github.com/tadjojo/Darb-gps/actions/runs/46179307503) completed successfully. All 12 staged SQL migration files applied to a fresh PostgreSQL 16 service container, followed by passing SQL assertions for organization and vehicle creation, viewer membership, mobile enrollment, GPS ingest idempotency, speed-limit alert creation, organization listing, viewer write denial, and role grants. The disposable container was stopped and removed at job completion.


## Verified staging deployment — 2026-11-29

- GitHub Actions deployment run [46268021359](https://github.com/tadjojo/Darb-gps/actions/runs/46268021359) completed successfully on the development branch.
- The workflow deployed `darb-gps-free-api-staging` to `https://darb-gps-free-api-staging.tadjojo.workers.dev`.
- The workflow performed live HTTP checks against `/api/v1/health/live`, `/api/v1/health/ready`, and `/api/v1/health/database`; all three passed, including the Supabase REST database probe using the server-side service-role secret.
- Worker test suite and Wrangler dry-run completed before deployment in the same job.
- This proves staging deployment and health/database connectivity, not authenticated end-to-end validation of every API route or Flutter client workflow.
- Production API URL, production frontend Worker, main branch, live Supabase schema, and PR #46 merge state remain unchanged.
- Next gate: execute authenticated staging API contract tests against a dedicated test identity and isolated test organization/vehicle; do not use or mutate production customer data. Verify auth, organization/vehicle membership, mobile ingest/history, hardware credential lifecycle, and alert rules before any client cutover.


## Latest branch CI verification — 2026-11-29

- Commit `8d3e64e0c337899c18272aa4cea460786933f9b6` triggered fresh branch validation.
- Cloudflare Worker Validation run [46270716522](https://github.com/tadjojo/Darb-gps/actions/runs/46270716522) passed: **73 tests passed, 0 failed**; Wrangler 4.50.0 dry-run succeeded. The generated bundle was 59.06 KiB (10.38 KiB gzip) and included the three configured rate-limit bindings.
- Android CI run [46270716542](https://github.com/tadjojo/Darb-gps/actions/runs/46270716542) passed, including Dart analysis, Flutter tests, debug APK build, and artifact upload.
- Web validation, Web Checks, static dashboard validation, and the legacy Production API Smoke Test also completed successfully in the same commit's workflow batch. The legacy smoke test is only a baseline check; it does not validate the Cloudflare Worker API routes.
- iOS simulator run [46270716497](https://github.com/tadjojo/Darb-gps/actions/runs/46270716497) had passed Dart analysis and Flutter tests; the simulator build was still running when this note was recorded. Do not mark iOS build complete until the workflow reports success.
- These CI checks do not close the authenticated staging API / Flutter end-to-end gate. Staging still points at the existing Supabase project; do not create or mutate test organizations/devices there. Continue with mock-based contract coverage and the disposable PostgreSQL harness until a genuinely isolated zero-cost test database is available.


## Verified CI and staging deployment — 2026-12-01

- Current branch head: `bf98ae99389e28f32992f1c86d266a9ea9ec7d8`.
- Cloudflare Worker Validation run [46655978950](https://github.com/tadjojo/Darb-gps/actions/runs/46655978950): success; Worker tests and Wrangler bundle validation passed.
- API staging deployment run [46655972885](https://github.com/tadjojo/Darb-gps/actions/runs/46655972885): success; Worker deployed to `https://darb-gps-free-api-staging.tadjojo.workers.dev`; liveness and configuration-readiness smoke tests passed.
- Pages staging deployment run [46655972853](https://github.com/tadjojo/Darb-gps/actions/runs/46655972853): success; homepage, `app.js`, `styles.css`, and `help.html` returned non-empty HTTP responses at `https://staging.darb-gps-web-staging.pages.dev`.
- Android CI run [46655978755](https://github.com/tadjojo/Darb-gps/actions/runs/46655978755): success; analysis, tests, debug APK build and artifact upload completed.
- iOS CI run [46655978909](https://github.com/tadjojo/Darb-gps/actions/runs/46655978909): success; analysis, tests, simulator build and artifact upload completed.
- Production API smoke run [46655978854](https://github.com/tadjojo/Darb-gps/actions/runs/46655978854): success; health/readiness, anonymous authorization rejection, invalid tracker credential rejection, login endpoint reachability, alert-route protections, and CORS preflight checks passed. These are smoke checks, not proof of authenticated business-flow acceptance.
- PR #46 remains open, draft, and unmerged. Production worker, production API base URL, and live schema remain untouched.
- Next work: isolated authenticated integration/contract tests for organization and vehicle permission boundaries, mobile device enrollment/location/history, hardware credential lifecycle, and alerts. Avoid mutations against the linked production Supabase project; continue synthetic fixtures and disposable PostgreSQL integration coverage until isolated staging DB is available.


## Signup gap discovered and fixed — 2026-12-01

- Staging dashboard previously exposed login only; no public signup route or UI existed, which explained why testers could not create accounts.
- Added rate-limited `POST /api/v1/auth/signup` Worker route, email validation, password length bounds (8–128 chars), safe upstream error messages, and response support for either immediate session tokens or email-confirmation-required state.
- Added signup form to the staging dashboard with password confirmation and email-confirmation messaging. When Supabase returns a session, the web UI logs in and continues to organization setup; otherwise it prompts for email confirmation and then login.
- Added Worker tests for signup input validation, proxying the Supabase signup call, token-return session case, and confirmation-required case.
- New implementation is on the development branch only and awaits current CI plus staging deployments/smoke tests. Supabase email confirmation configuration is not changed by this code; if confirmation is enabled, users must confirm their email before login.


## Signup fix deployed to staging — 2026-12-01

- Worker signup route and email signup UI are deployed to staging.
- Worker validation (tests + bundle) passed; API staging deployment, configuration secret setup, and liveness/readiness smoke tests passed at commit `0b572ff6b9addf3f5873d56185edb08dff5f5363`.
- Pages staging deployment and smoke checks passed at the same commit, including homepage, JavaScript/CSS, and new `guide.html` content verification. The prior `help.html` asset was intermittently empty in the Pages preview; staging route and workflow now use `guide.html`, and Pages/Worker deploys are serialized.
- Signup can create email accounts via Supabase Auth. If email confirmation is enabled in the project, the UI instructs the user to confirm before login. Supabase Auth configuration was not changed.
- CI validates route logic and UI wiring, but a direct end-to-end signup with a real email has not been run from this environment; external DNS/network access for direct probing is unavailable here.
