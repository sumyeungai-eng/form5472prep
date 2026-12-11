# Cron fixes, round 2

Branch `fix/w1-crons` in `f5472-wt/w1-crons`. The round 2 changes build on the existing uncommitted cron work.

| Area | Round 2 files |
| --- | --- |
| Cron alerts | `src/lib/cronAuth.ts`, `src/lib/cronAuth.test.ts` |
| Fax status poll | `src/app/api/cron/fax-status-poll/route.ts`, `src/lib/fax/extension.ts`, `src/lib/fax/extension.test.ts` |
| Support mailbox | `src/lib/supportMail/run.ts`, `src/lib/supportMail/run.test.ts` |

- A failed Telegram send releases the per-instance dedupe claim before logging a warning. A later invocation can send the alert.
- The Form 7004 candidate read retries once on transient database errors. If the retry also returns a transient database error, the cron preserves the Form 5472 results and reports `extensions.skipped: "db_unavailable"` with a warning. Alerting still applies to independent reconciliation errors.
- A support mailbox run with a created row attempts one terminal update. A bookkeeping failure is logged and the caller receives the original import outcome.

The targeted Vitest suite passed with 229 tests across 16 files. `npx tsc --noEmit` exited 0. The work remains uncommitted in the lane B worktree. Shared alert deduplication and the blog-release status code remain deferred.
