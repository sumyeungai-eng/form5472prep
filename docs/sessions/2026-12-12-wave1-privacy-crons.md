# 2026-12-12: Filing plan Wave 1 (privacy + crons)

**Branch:** `fix/w1-privacy` (worktree `~/Developer/f5472-wt/w1-privacy`). It merges `fix/w1-crons` (worktree `~/Developer/f5472-wt/w1-crons`). Plan: `docs/reviews/2026-12-11-filing-improvement-plan.md` on branch `docs/filing-improvement-plan` (not pushed).

**Shipped:** the privacy commit, the crons commit, the merge, and a time-budget fix, pushed to main.
- **Privacy:**
  - `src/lib/fax/clientStatus.ts`: FAILED is shown to customers and partners as "in progress" everywhere: portal banner, dashboard, filing page, chat prompt, partner list and filter, SSN lock, January/March reminders.
  - Filed copy and documents card only after CONFIRMED.
  - Customer payloads no longer carry `faxStatus`, `faxedPdfKey` or `faxConfirmationKey`.
  - Telegram carries ids, paths and references only.
- **Crons:**
  - `src/lib/cronAuth.ts` `withCronAuth` on all 8 crons: fail closed without `CRON_SECRET`; ids-only alerts, deduped hourly per instance.
  - `src/lib/dbRetry.ts` retries reads only (P1001, P2024, init errors).
  - fax-status-poll skips quietly on a DB blip; time budget lowered 45 s → 35 s.
  - support-mail run: one terminal write; a failed probe writes a row without running the full sync.

**Evidence:** merged branch passed 5,267 vitest tests, tsc and `next build`. Reviews are in `~/Developer/f5472-wt/specs/w1-review*`.
- Opus: round 3 SHIP.
- Codex: FIX FIRST through round 4. Its last open point is that fax finalize has no deadline of its own, so a slow finalize plus the alert can pass 60 s. That risk predates this change; this change only adds the alert. The orchestrator shipped on Opus SHIP and the user's "codex works, opus reviews" instruction. Residual risk is tracked in Wave 3.2 (split finalize).

**Contracts:**
- Never show customers or partners a failed fax. Use `clientFaxStatus`.
- New crons must use `withCronAuth`.
- Telegram text is identifiers only.
- **Signing system untouched (owner rule).** The sign route's "Tax years" Telegram line is kept.

**Behaviour change to note:** customers whose filing is FAXED but not yet CONFIRMED can no longer download the faxed copy.

**Deferred:**
- Cross-instance alert dedupe and Form 7004 order ids in alerts → alert-outbox round (1.6).
- fax-receipt endpoint during a re-fax → Wave 3.
- Staff marking a never-faxed filing FAILED now looks like "faxing" to the customer → a later wave.
- plaid `error_code` in alerts.
- blog-release non-2xx on IndexNow failure.

**Owner-gated (Wave 0):** TELNYX_PUBLIC_KEY, DIRECT_DATABASE_URL then the pooled DATABASE_URL, Neon suspend settings, CI-gated deploys, confirming CRON_SECRET is set in production (crons now refuse to run without it).
