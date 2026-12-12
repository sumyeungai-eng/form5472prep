# 2026-12-12 — Wave 4.1/4.2: the order wizard never blocks and never loses answers

Plan: `docs/reviews/2026-12-11-filing-improvement-plan.md` (v3, Wave 4). Plan and review docs live on local branch `docs/filing-improvement-plan` and are NOT pushed (they list exploitable gaps; publishing is an owner decision).

## Ownership
| Checkout / branch | Owns |
|---|---|
| `~/Developer/f5472-wt/w4-intake` / `fix/w4-intake` | wizard (`src/components/wizard*`), filing edit loader, staff year editor and loader, `src/app/api/filings/[id]/route.ts`, `src/app/api/checkout/route.ts`, `schemas.ts`, `completeness.ts`, `partV.ts`, `yearJsonRows.ts`, `pdf/packageInput.ts`, `pdf/preflight.ts`, `admin/reviewQueue.ts`, `admin/filingActions.ts` (package select and year row saves) |
| `~/Developer/f5472-wt/w2-stage1` / `fix/w2-stage1` (fb2f7dc) | Stripe webhook, outbox, cron, migration. Shipped together with this lane. |
| Main checkout `~/Documents/Claude work/form5472` | another session's: untouched |

Signing system untouched (owner directive 2026-12-11).

## What shipped
Customer-side checks now WARN and never block save, Next, Save for later or Pay (CLAUDE.md "never block payment"):
- Malformed values are stored as drafts with warnings (`validationIssuesJson.customerDraft`, `truncatedTextFields`), never refused.
- Staff see them: W48 texts include what the customer typed; the review queue lists intake warnings and draft values for paid orders without a package.
- New staff pre-flight FAILS (customer checkout stays open):
  - A52: no tax years / no filing forms;
  - A53: blank printed EIN;
  - A54: missing US ZIP (US addresses only).
- Resume hydrates every customer-editable year field. Each step PATCHes only the fields the customer changed (dirty tracking).
- Amount parsing is strict: whole-string match, no exponents or leading-zero tricks; 64-character input limit enforced in one shared handler. Oversized and truncated values stay non-numeric with a staff W48.
- Defaults: the last completed tax year is pre-selected; Form 7004 answers survive clearing and reselecting a year; foreign postal codes are kept.
- The customer draft DELETE is fenced on `status: "DRAFT"` at write time (409 if a payment won the race).
- GENERATOR_VERSION bumped to 2.5.3.

Review: Codex read-only + fresh Opus, same brief, 22 rounds (final round 22: Codex SHIP + Opus SHIP, 2026-12-13) (round files in `~/Developer/f5472-wt/specs/w4-review*-{codex,opus}.md`, local only). The owner chose "one more fix round" over shipping on a split verdict at round 8.

## Contracts for future editors
- A customer-facing validation must never return 400 for a content problem. Store the draft, add a warning, and surface it to staff (W48 / queue).
- New intake checks: warn client-side, keep the raw value, and add an A-code only on the staff pre-flight.
- `packageFilingSelect` must include `validationIssuesJson`, or staff reruns lose W48s.
- Step-save handlers must stay dirty-tracked; never resend a step the customer didn't touch.
- Round 15 matches Part V transactions and non-cash transfers by `id` within each tax year and array. Readers hydrate ID-less rows as `legacy:<year>:<arrayName>:<index>` and a save persists those IDs. Give new rows UUIDs, including copies. If a request repeats the same ID, its first occurrence keeps the ID and later occurrences receive UUIDs.
- Intake saves derive truncation flags from clipping and the matched row's unchanged trimmed fields. A legacy text flag without a field list clears when its description or valuation method changes. The wizard submits a bounded prefix past the display limit so PATCH can detect clipping. Manual-entry promotion over the Part V text limits (description 2,000 / counterparty 200) clips and sets `textTruncatedFields`, so W48 names the year and row (fix 20). Customer PATCH payloads never carry server-owned truncation flags (`textTruncated`, `textTruncatedFields`, `amountInputTruncated`, `originalAmountInputTruncated`, `fairMarketValueTruncated`); the server derives them (fix 21).

## Open
Owner-gated: none new.

Follow-ups (P3, non-blocking, from the reviews):
- Some built-in validation and server messages are still English-only (translation is off).
- The v1 wizard warning banner can repeat inline warnings.
- The admin queue loads full year data for 100 rows (select fewer fields).
- A field still 400s if it contains NUL or exceeds 20k characters in non-draft text fields (abuse-sized only).
- Manual-entry description input has no visible length hint (customer sees 2,000 chars after reload; staff get W48).
- Customer-hidden stored FTIN when the owner answers "No": staff-only warning; the customer can't clear it.

## Lane notes
- Codex `exec -s workspace-write` implements; Codex `-s read-only` + an Opus deep-reasoner review with the same brief.
- Late rounds reviewed only the fix delta (diff-of-diffs in `specs/w4-fix*-delta.patch`). Each round found new edge cases. Late rounds bound P1/P2 to customer/staff harm only.
