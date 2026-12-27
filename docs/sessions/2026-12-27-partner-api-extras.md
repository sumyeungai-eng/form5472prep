# 2026-12-27: partner API, release D (export, Form 7004, test keys, OpenAPI)

Checkout: `~/Developer/f5472-wt/auth-next-redirect`, branch `feat/partner-api-extras` (from `50ee8e7`).
Plan: `docs/reviews/2026-11-30-partner-api-plan.md`, stage 4. Developer contract: `docs/partners-api.md`.

## What shipped
- **CSV export:** `GET /filings.csv` and "Download all (CSV)" on the partner dashboard.
- **Form 7004 for partners, $19:** page `/partner/extensions` (Stripe page) and `/api/partner/v1/extensions` (saved card).
- **Test keys:** `f5p_test_...`, chosen when creating a key.
- **OpenAPI file:** `public/partner-openapi.json`, linked from `/partner/api`.
- Migration `20261227150000_partner_api_extras`: `PartnerApiKey.test`, `Filing.testStatus`, `ExtensionApplication.partnerId`, `partnerIdempotencyKey` and `chargingAt`. Additive.

## Contracts
- **A test filing is an unpaid `DRAFT` for ever**, with `testStatus` set and `partnerHidden` and `adminHidden` true. Only `testStatus` moves after submit. The database refuses any other status (`Filing_test_stays_draft`). Outside an API call, `getOwnedFiling` and `partnerOwnsFiling` treat it as missing, so no page, link or email works for it. Staff actions and messages skip it too.
- **Any new list, count or export of filings needs `testStatus: null`** (or `visibleTo()` in the API). A live key and a test key never see each other's filings.
- A test client's address is stored with `.test.invalid` added, so it can't touch a real person's account or get mail. The API shows it without the ending.
- `paidAt`, `signedAt` and `faxedAt` stay empty for test filings. Test SSNs are validated and dropped.
- **A partner's Form 7004 order has the partner's own name, email and user.** That is why every email goes to the partner. Never put the client's email on it; staff can't change it on these orders.
- The partner sees a failed fax as `faxed`, as with filings.
- `src/lib/partner/card.ts` charges both kinds of order. `chargingAt` locks a Form 7004 order like a filing, the same cron settles lost charges, and `recordCheckoutPayment` is still the only way an order becomes paid.
- Checkout for a partner's Form 7004 order reuses the open Stripe page and refuses while the card is being charged. Its Stripe key names the page before it. Only the partner who ordered can open it. For partner orders and partner filings, a second page opens only when Stripe confirms the first one ended. Public Form 7004 orders keep their old key.
- A lost charge that Stripe has no trace of unlocks the order after 2 minutes and alerts staff (`charge_unsettled`). If it goes through later, the Stripe webhook records it, or alerts staff when the order was paid another way. That needs `payment_intent.succeeded` switched on for our webhook in Stripe.
- Notices carry `test: true` or `false`. It is the only field added.
- A changed call or field also changes `public/partner-openapi.json`; `openapi.test.ts` compares it with the routes and the returned fields.

## Not included
- Status notices for Form 7004 orders, changing or deleting a Form 7004 order, Form 7004 with a test key, and Form 7004 PDFs on the dashboard (they are emailed; the API has them).

## Evidence
- 2,053 related tests in 121 files pass; `tsc` and `next build` are clean.
- Two walk-throughs on a fresh local database pass: filing payments (release B again) and this release (test keys, CSV, notices, Form 7004 on the dashboard and through the API, three payments at once, a declined card, a lost answer, another partner's orders, a cancelled page).
- `/partner`, `/partner/extensions` and `/partner/api` checked by eye at desktop and phone width.
- Codex (sol, read-only) reviewed five times. Four rounds found problems, now fixed; the fifth said SHIP.

## Not tested
- A real Stripe charge, for a filing or a Form 7004 order. All payments ran against a stand-in for Stripe.

## Open
- **Owner:** switch on `payment_intent.succeeded` for the live webhook in Stripe; one real card save and API payment; a pilot partner; client consent wording; neutral sending domain for client emails.
- Small points from the last review, not fixed: a wrong `priceCents` closes an open Form 7004 payment page before it is refused; a test edit that loses a race with submit answers 404 instead of 409; a partner can un-hide a test filing by its id, though no list shows it.
- Test filings are never deleted. Add a cleanup when there are thousands.
