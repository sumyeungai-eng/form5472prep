# Wave 2 Stage 1 payment outbox

| Checkout and branch | Files owned in this stage |
|---|---|
| `f5472-wt/w2-stage1` on `fix/w2-stage1` | Outbox schema and migration, payment recorder and worker, webhook and return-page payment promotion, outbox cron, email idempotency, application paid notifications, conditional PDF persistence, and their tests |

The changes are in the worktree. Commit, deployment, production migration and legacy backfill are owner-controlled.

- The Stripe webhook and return page use the same payment claim and task insertion transaction. Webhook retries and the five-minute cron can drain outstanding work. An application status advances only from a payable status.
- Tasks carry operational IDs, amounts and fixed codes. Fenced leases protect the worker state and package publication. Each generated object has its own key. Customer confirmation keeps unreleased packages in staff review.
- Email deduplication relies on EmailLog, including delivery statuses subsequently written by Resend. Provider acceptance followed by a failed audit write can still produce a duplicate send.
- Stage 1 retains the stale-session staff refund alert. Checkout scope binding, reconciliation and refund holds belong to later stages.
- The owner can dry-run `npx tsx scripts/outbox-backfill-legacy.ts --since YYYY-MM-DD` after migration. It lists individual missing effects in both legacy classes. With `--apply` it verifies charges, records unmatched legacy redirect payments and prints the tasks actually inserted. The cron processes those tasks.

The requested Vitest run passed 293 tests in 18 files. The adjacent regression run passed 220 tests in 8 files. TypeScript and the schema-only Prisma migration comparison passed. Tests use mocked Prisma transactions and providers. Real PostgreSQL concurrency verification is deferred per the Fable amendment. Prisma validates the schema and generates the client without connecting to production.

## Stage 1 addendum

- When Stripe supplies an email on a freshly claimed filing with neither a metadata user ID nor a bound user, the payment transaction normalizes the email, upserts the user and binds the filing. The magic-link and confirmation tasks capture the bound recipient during the payment transaction. The transaction checks ownership under the payment claim's row lock and keeps the browser session for the new binding.
- The generation worker persists `PDF_MISSING_FORMATION_DATE`, `PDF_MISSING_FIELDS` or `PDF_INPUT_NEEDS_REVIEW` in the filing's staff pre-flight failures and in the DONE task result. The finding, DONE state and deduplicated staff alert commit together under the task lease. The review queue prioritizes the failed pre-flight and displays a badge. The alert carries order, payment and task identifiers. The receipt still sends, and transient failures can retry.
- Prisma validate and generate passed. The Stage 1 run passed 298 tests in 18 files. The adjacent run passed 37 tests in three files. `npx tsc --noEmit` exited zero with no diagnostics. The addendum required no migration changes and remains uncommitted.

## Review fix round

- The return page only verifies and records the session, then reloads the filing. A P1001 keeps the customer on the processing state. The webhook and cron use the same task deadlines and leave time for lease acknowledgment. Cron uses a 40-second drain within its 60-second route and reports recent FAILED tasks as well as old PENDING tasks through its hourly dedupe.
- The payment transaction records recipient identity, email, amount and currency. Customer tasks with a changed owner finish with a finding and an IDs-only staff alert. The webhook also persists a deduplicated alert for a paid session with unmatched order metadata.
- The additive migration adds `FilingYearData.updatedAt`. The worker locks the generation inputs and compares the filing timestamp plus every year row’s identity and timestamp before publishing. On a mismatch it retries from fresh inputs without charging an attempt and discards any unreferenced upload when storage is available. Snapshot rows, the package pointer and task completion commit together. Deterministic template and input failures go to staff pre-flight, and infrastructure failures remain retryable.
- Draft supersession takes the task lease lock and checks each draft’s identity, company and years in the write. The backfill checks successful EmailLog effects for both legacy classes, including the no-payment-required Stripe path, and excludes admin test orders.
- The worker passes the prior PDF bytes and signature locations to the confirmation renderer only for its own generated package without an SSN. The pre-existing renderer uses the bytes to choose copy and sends no package in the Resend request. Staff release remains the only route for customer package delivery. Coverage asserts both the inputs and the outbound request.
- The migration and code remain in the worktree. PostgreSQL lock behavior remains unverified against live PostgreSQL per the Fable testing amendment.

### Files changed in the fix round

- `prisma/schema.prisma` adds the filing-year update timestamp.
- `prisma/migrations/20261212120000_payment_outbox/migration.sql` adds the matching DDL to the existing additive migration.
- `scripts/outbox-backfill-legacy.ts` requires an ISO cutoff, verifies payment on apply and reports inserted tasks.
- `src/app/(app)/filings/[id]/page.tsx` records the payment with no inline drain.
- `src/app/(app)/filings/[id]/page.test.tsx` checks both return paths avoid draining.
- `src/app/api/cron/outbox/route.ts` reserves time for attention and includes recent failures.
- `src/app/api/stripe-webhook/route.ts` records unmatched paid sessions.
- `src/app/api/stripe-webhook/route.test.ts` covers provider deadlines, staff edits, mail snapshots, generation findings, leases, alerts and confirmation behavior.
- `src/lib/outbox/deadline.ts` bounds asynchronous work and supplies a cancellation signal.
- `src/lib/outbox/drain.ts` applies the deadlines while preserving fenced retries and deferrals.
- `src/lib/outbox/handlers.ts` applies publication and supersession fencing, immutable mail inputs and findings.
- `src/lib/outbox/lease.ts` defines the deadline error code.
- `src/lib/outbox/record.ts` records payment-time mail inputs and durable unmatched-session alerts.
- `src/lib/outbox/tasks.ts` defines mail payload parsing and finding codes.
- `src/lib/outbox/legacy.ts` shares legacy query predicates and per-effect classification.
- `src/lib/outbox/backfill.test.ts` covers the CLI cutoff, dry run and exact apply reporting.
- `src/lib/pdf/generatePackage.ts` identifies deterministic tax-year and signer-title errors.
- `src/lib/pdf/persistPreflight.ts` supports transactional verbatim snapshots.
- `src/lib/supersedeDrafts.ts` checks draft identity, company and years in the update.
- `src/lib/supersedeDrafts.test.ts` covers draft changes between lookup and update.
- `src/lib/email.ts` bounds Resend calls and formats the captured charge.
- `src/lib/applicationNotifications.ts` sends application mail using payment-time values.
- `src/lib/utils.ts` formats the captured payment currency.
- `src/lib/storage.ts` supports cancellation for outbox PDF operations.
- `src/lib/telegram.ts` applies the task deadline to Telegram.
- `src/lib/analytics/metaServer.ts` applies cancellation to Meta purchases.
- `src/lib/apns.ts` applies cancellation to Apple push requests.
- `docs/sessions/2026-12-12-wave2-stage1-outbox.md` records the fix round and owner runbook.

### Fix-round verification

- `npx prisma validate` passed using a placeholder PostgreSQL URL for schema validation. Prisma generated the client, and the schema-only diff matches the migration SQL.
- The requested Vitest run passed 790 tests across 41 files. The render suite self-skipped because PyMuPDF is unavailable. The adjacent supersession, APNs and Telegram suites passed 47 tests across four files.
- `npx tsc --noEmit` exited 0 with no diagnostics. `git diff --check` passed. Database scripts and deployment were not run.

## Review fix round 2

- Payment confirmations check EmailLog first. Stripe receipt lookup failures fall back to a confirmation without the receipt URL unless the task was cancelled or timed out. The template chooses its subject and copy from the generated PDF key and SSN flags without fetching package bytes.
- One final SQL query reads the current owner, partner, and partner email for customer outbox mail. A mismatch records the finding and an IDs-only staff alert. Production outbox mail retries when Resend delivery is unavailable or returns a stub result.
- Claims and acknowledgments use transaction-local Postgres statement timeouts of up to five seconds. A claim that resolves after cancellation rolls back the lease and the attempt increment. PDF generation starts with at least 20 seconds left and has up to 30 seconds while leaving five seconds for acknowledgment. Other tasks keep the ten-second cap.
- Legacy $0 redeliveries and backfill use the same EmailLog checks under the payment claim. Backfill requires `--since 2026-09-29` or later, accepts `--ids a,b,c`, and queues effects only for PAID or PDF_GENERATED filings with a qualifying `paidAt`. Undated candidates appear as manual review in both modes.
- The cron queues a Telegram attention alert under a unique key derived from the hour and the sorted set of attention task IDs. The next outbox drain delivers it. Attention alerts retry independently and are excluded from their own source list.
- Prisma validation passed. The requested Vitest run passed 811 tests in 41 files. The PDF render suite skipped its one test because PyMuPDF was unavailable. TypeScript exited zero with no diagnostics. Database scripts were not run and the changes remain uncommitted.

## Review fix round 3

- Drafts with a Checkout session are excluded from supersession. Successful payment claims clear both supersession markers and reconcile partner overpayments, including when backfill claims a legacy payment.
- A missing PDF key on a `PDF_GENERATED` filing qualifies for backfill and for fenced generation or a staff finding. Confirmation emails use package-in-review copy when a legacy package already exists.
- Each recent FAILED task gets one durable cron attention alert. The pending-backlog scan retains its hourly dedupe. Attention alerts contain IDs only and complete if admin email or Telegram succeeds. Successful staff resends record the matching active task key in EmailLog.
- Prisma validation and TypeScript passed. The requested Vitest run passed 1,209 tests across 56 files. The PDF render test skipped because PyMuPDF was unavailable.

## Review fix round 4

- Webhook and return-page claims clear draft archive markers with the payment. Supersession, admin draft actions and orphan cleanup check draft status at write time. Duplicate drafts with Checkout sessions qualify for supersession again.
- The legacy backfill dry run reports hidden non-draft orders as “hidden paid — review” within the cutoff and includes undated rows. Apply preserves archive markers on legacy claims.
- Cron resets failed attention rows to pending with a two-minute delay and a fresh retry budget. Per-task attention rows remain eligible for requeue after the source task ages out of the 24-hour reporting window.
- The requested Vitest run passed 677 tests across 28 files. The admin draft and bulk archive routes passed 20 additional tests across two files. `npx tsc --noEmit` exited zero with no diagnostics. All checks ran without a database. The changes remain uncommitted.

## Rollback runbook

Before rolling production back to a pre-outbox build, confirm that the count of `OutboxTask` rows in `PENDING` or `LEASED` is **0**. If any remain, roll forward instead. Rolling back would strand unprocessed tasks because Stripe will not redeliver events it already received a 200 for.

**Open owner check.** Confirm that the Stripe account and webhook endpoint are dedicated to this app. If they receive paid sessions from other sites, those payments will trigger orphaned-payment alerts.

## Review outcome and follow-ups (2026-12-12)
Five review rounds (Codex read-only + fresh Opus, same brief). Final verdicts on the fix4 delta: Codex SHIP, Opus SHIP. Review files: `~/Developer/f5472-wt/specs/w2s1-review*-{codex,opus}.md` (local, not in repo).

Accepted P3 follow-ups (not blocking):
- The customer's own draft delete (`src/app/api/filings/[id]/route.ts` ~894) is not fenced on DRAFT. A delete racing a payment claim loses the row; staff are still alerted via `subject_missing` → `outbox_task_failed`. That file is owned by the Wave 4 lane: fence it there.
- A superseded duplicate draft can still have an open Checkout session and be paid. The claim un-hides it, but nothing alerts on "paid twice for the same LLC/years". Later: expire the Stripe session on supersede.
- Requeued `attention:failed:*` rows are reset with attempts 0 and lose `lastErrorCode`. Log it before the reset.
- The backfill dry run's "hidden paid — review" list includes CONFIRMED orders staff archived on purpose, and it omits rows before `--since` even with `--ids`. Always dry-run before `--apply`.
- Staff resend at the same instant as a worker send can email twice (accepted).
- Unrecognised generator errors retry ~3 h before FAILED. Task payloads keep the recipient email indefinitely (no DONE-task cleanup yet).
- Paid filings hidden before this deploy are not auto-unhidden. Unhiding needs a DB change, because the admin draft route rejects non-DRAFT rows.
