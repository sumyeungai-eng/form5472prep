# 2026-12-13 Wave 0 operational alerts

## Ownership

The implementation is in `~/Developer/f5472-wt/wave0-alerts` on `fix/wave0-alerts`, based on `f4483eb`. The changes are uncommitted. The Wave 0 paging changes cover the two alerts Sum received in section 8 of `errors-2026-12-13.md`, abandoned-draft reminders and browser errors, plus shared `[ops]` and Telegram `Ref` traceability.

| Owner | Area |
| --- | --- |
| Wave 0 implementation | Draft reminder and browser paging, shared alert traceability, portal-smoke read retry, and blog fallback logging |
| Sum and staff | Respond to Telegram pages and use `Ref` to find the matching `[ops]` line in the server logs |
| Wave 2 | Durable incident aggregation, support-mail and IndexNow escalation, cross-instance deduplication, and notification delivery monitoring |

## Paging guarantees

- `abandoned-draft-reminder` lets Prisma set `Filing.updatedAt` on a successful claim. A failed send rolls back to the pre-claim timestamp and preserves customer edits made during the send. HTTP 408, 429, 5xx, and network or timeout failures count as retryable only after rollback and if the draft will be eligible for the next daily run and still eligible 26 hours from the current run. One or two retryable failures in a run are logged. Three or more qualify for a page, as do permanent HTTP failures, missing email configuration, unexpected failures, failed rollbacks, and failed sends that miss either eligibility check.
- `client-error` logs every accepted report. Admin becomes eligible for a page at five reports within a rolling hour. Each other family is eligible on its first report. The eight families are `admin`, `applications`, `dashboard`, `file`, `filings`, `partner`, `portal`, and `other`. Each has a one-hour family cooldown per instance. Delivery failure lets the next qualifying report try again. Telegram carries the triggering report's reference, the actual count for that family in the rolling hour at send time, and the fixed family name. The endpoint retains the 2 KB limit and empty HTTP 204.
- `support-mail-sync` and its mail helpers and tests match `origin/main`. A configured sync failure returns HTTP 500 and qualifies for the existing three-line cron error page. The shared wrapper keeps that Telegram format and still emits a structured warning. `blog-release` and IndexNow retain their existing escalation through the shared cron wrapper.

## Shared traceability and diagnostics

- `cronAuth.ts` emits one structured warning per run with issues. It records the cron name, an eight-character hexadecimal reference, counts, filing IDs, safe per-item details where supplied, and the alert outcome. Hard errors, attention, throws, and retryable bursts qualify for pages. Equivalent issues share a one-hour process-local deduplication window, and failed delivery releases the claim. Reminder diagnostics include the filing ID, an allowlisted error class, a numeric HTTP status when available, and a fixed summary.
- `errorAlert.ts` includes numeric digests in `[ops] server-error` logs. It logs and pages the two Plaid error events using fixed event names and safe identifiers. The matching log and Telegram message share a new reference.
- `portal-smoke` retries a recognized transient status lookup once, reports recovered reads in the run log, and pages on an exhausted lookup or a render failure. The full streamed-response check remains in place. The default retry classification used by fax callers stays the same.
- `blog.ts` warns once per failed logical read for P1001, P1002, P2024, and Prisma initialization failures. The warning includes the operation and a valid slug or `none`. Unexpected exceptions still log at error level. File fallback behavior stays the same.

## Contracts

- Telegram content consists of server-authored text, safe identifiers, counts, and a reference. Browser paths are reduced to an allowlisted family. Browser error logs use `digestFp`, the first 12 hex characters of HMAC-SHA256 keyed by `SESSION_SECRET` over `"client-error-digest\0" + digest`. The field is omitted when the secret is unavailable. Trusted server error logs retain their numeric digest field.
- A filing ID belongs in the run record when the route supplies one. Shared cron telemetry preserves error and attention counts for callers that supply counts only.
- Thrown cron handlers preserve their original rejection after reporting. Payment, fax, outbox, and signing retain their existing escalation paths.

## Fix round 7

- Browser reports in a non-admin family cooldown can page when the fixed global hour expires. The first successful non-admin page opens the next global hour, and fallback pages preserve the original family cooldown.
- Reminder queries sort by `updatedAt` and then `id`. A retryable failure pages when its cohort query returns 200 drafts.
- Statusless `UND_ERR_SOCKET` failures page whether the code is on the error or its cause. Statusless `ECONNRESET`, `ETIMEDOUT`, and generic fetch failures still qualify for retries.

## Verification

| Command | Tail |
| --- | --- |
| `npx vitest run --no-cache src/lib/cronAuth src/lib/errorAlert src/app/api/client-error src/app/api/cron src/lib/supportMail src/lib/dbRetry src/lib/blog "src/app/(app)"` | `Test Files 30 passed (30)`, `Tests 559 passed (559)` |
| `npx tsc --noEmit` | Exit 0 with no output |
| `./node_modules/.bin/eslint src` | Exit 0 with 0 errors and one existing `@next/next/no-img-element` warning in `src/components/MessagesPanel.tsx:193` |
| `git diff origin/main --stat -- src/lib/supportMail src/app/api/cron/support-mail-sync` | Exit 0 with no output |

Vitest ran with result caching disabled because `node_modules` points outside the worktree.

## Open follow-ups

- Wave 2 owns the durable client-error counter and cooldown across instances and cold starts, along with support-mail and IndexNow escalation. Acceptance tests from the Wave 0 reviews:
  - **Killed-run loop.** Leave seven consecutive support-mail cron runs unfinished over 70 minutes after an initial transient failure. Count stale unfinished runs and send the overdue page from durable history before another stalled IMAP operation can consume the cron budget. When a scan deadline leaves a known import incomplete, retain it for recovery and keep the failure visible to staff.
  - **Cross-instance recovery.** Put a customer reply in the mailbox nine minutes before the first of two failed probes. Start a fresh instance at minute 20 with an empty 25-minute probe. Recover the outstanding range without waiting for new mail, or page when recovery is overdue. Clear the incident only after a successful scan covers the missed range.
  - **Quiet-run database cost.** Run a full day of healthy, empty probes with no recovery pending. The scheduled checks make zero Prisma calls, so the scale-to-zero database can stay asleep.
  - **Deduplication key separation.** Page on a transient burst at minute 20. Verify that an auth or parse failure at minute 30 can still page and that overdue recovery at minute 61 can page even after the burst. Duplicate notifications for each incident are suppressed across instances.
  - **IndexNow persistence.** Repeated transient failures across daily runs trigger escalation, and failed URLs remain eligible for retry after aging out of the daily release window.
- Add per-filing escalation for repeated retryable abandoned-draft reminder failures.
- Sum and staff can verify production log correlation after release by searching the reference from a Telegram page. Verification for this worktree uses mocked delivery.
