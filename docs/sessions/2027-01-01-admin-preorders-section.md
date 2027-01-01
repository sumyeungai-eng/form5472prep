# 2027-01-01: Pre-orders section in admin

Checkout: `~/Developer/f5472-wt/prepaid-draft`, branch `feat/preorder-2026` (from `c4ca1881`).
Files: `src/app/admin/filings/page.tsx`, `src/app/admin/_components/adminNavConfig.ts`, `src/lib/admin/counters.ts`, `src/lib/admin/filingSections.ts` (new), tests.

## What shipped
- **Filings → Pre-orders** (`/admin/filings?preorder=1`) with a sidebar count: paid, not submitted yet. Shows the amount, when it was paid and "Waiting for the 2026 IRS form".
- **Paid orders** (`?paid=1`) no longer lists unsubmitted prepaid drafts.
- **Unfinished drafts** (`?status=DRAFT`) lists never-paid drafts only. Both sections drop the summary boxes, the Review and Signed columns and the links that only fit paid orders.
- View only: no order, payment, email or database change.
- Follow-up: `finalizeFaxDelivered` also sets `inReview: false`, so delivered orders leave Needs review. Setting the status to CONFIRMED by hand does not.

- **Partner hold:** `partnerWaitMessage()` in `src/lib/preorder.ts` refuses payment (409) for a partner draft with a year that can't be prepared yet: `/api/checkout`, `payWithSavedCard` and test-key `submit` (`field: "taxYears"`). The review page shows the reason and disables Pay. Bumping `LATEST_FORM_1120_YEAR` lifts it. The owner agreed to this on 1 January 2027; it is an exception to "never block payment", because partners have no paid-but-waiting state.

## Contracts
- A paid, unsubmitted order is still `status: DRAFT` with `prepaidPaymentRef` set. `PREORDER_WHERE` and `isPreorderRow` in `src/lib/admin/filingSections.ts` are the one rule; change them together.
- The default list, the archive and the review queue keep their rows.
- `preorders` is the last query in `getAdminCounters()`; its tests depend on call order. The key also appears in `/api/admin/v1/counters`.

## Evidence
- Related tests (40), `tsc`, `eslint` and `next build` pass. Review: Opus, read-only: ship. Its two small findings are fixed (sticky review filters in the drafts list; a Stripe-paid order set back to DRAFT is no longer listed as never paid).

- CI failed on `00db628e`: `src/app/api/admin/filings/[id]/route.test.ts` checks the text of the filings page and still expected prepaid drafts under paid-only. Fixed in the follow-up. Run that file whenever the filings page changes.

## Open
- Partners get no email when 2026 opens (direct customers do).
- Codex review of the partner hold, left as rare or older: a payment page opened for an earlier year still takes payment if the draft is then switched to 2026 (staff then hold the order); the $99 page does not check whether a typed order reference belongs to a partner; the intake sidebar says "After payment" to a partner's client.
- The 2026 Form 1120 was not released on 1 January 2027. Release steps: `docs/specs/f1120-2026-swap.md`.

- Select-all plus Archive, or Hide, can still archive a paid pre-order without a confirmation (older behaviour).

## Lane notes
- The owner asked for Codex to build and Opus to review. Both business Codex accounts were out of credits, so the personal one built it.
