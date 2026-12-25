# 2026-12-25: partner API, release B (saved card, pay and submit)

Checkout: `~/Developer/f5472-wt/auth-next-redirect`, branch `feat/partner-api-pay` (from `3462f95`).
Plan: `docs/reviews/2026-11-30-partner-api-plan.md`. Developer contract: `docs/partners-api.md`.

## What shipped
- **Saved card** at `/partner/api`: save, replace, remove. Stripe's own page takes the card. We store a reference and a label. Portal sign-in only; an API key can't change the card.
- **`POST /api/partner/v1/filings/:id/submit`** with `priceCents`: charges that card at the partner price and submits the filing.
- Migration `20261225090000_partner_card`: three nullable columns on `Partner`, one on `Filing`, one unique index. Additive.

## Contracts
- `Filing.chargingAt` is the lock while a saved card is charged. Any new code that edits, deletes or takes payment for a DRAFT must require `chargingAt: null` in its write. Today: filing PATCH and DELETE, admin delete, all staff filing actions, client link, binding an email, checkout.
- `Filing.stripeSessionId` holds the charge's own id (`api_...`) during and after an API charge. The same id is Stripe's idempotency key and `metadata.chargeId`.
- A charge with an unclear answer is never sent again. `settleCharge()` looks it up at Stripe after 2 minutes, on the partner's next request or from the outbox cron (every 5 minutes).
- If a charge is still unconfirmed after 15 minutes, staff get one `charge_unsettled` alert.
- An open checkout page must be confirmed closed by Stripe before the card is charged; on any doubt the API answers 409.
- Only Stripe statuses 400, 401, 402, 403 and 404 count as "nothing was charged".
- `recordCheckoutPayment()` stays the only way a filing becomes paid. The API passes it a session-shaped object.
- `partnerChargeCents()` in `src/lib/pricing.ts` is the one partner price: shown, confirmed and charged by the API.
- `checkout.session.completed` in setup mode means a card was saved. The webhook handles it before the paid path. No Stripe dashboard change was needed.
- Signing is unchanged.

## Evidence
- Local run on embedded Postgres with a stand-in for Stripe: save, replace and remove a card; pay; wrong price; repeat; four at once; declined; bank approval needed; answer lost before and after the money moved; cron and a retry together; edit, delete, checkout and client link refused during a charge.
- Targeted tests, `tsc --noEmit`, `next build`; all migrations applied to an empty database.
- The first push (`ba00428`) failed CI: two test files outside the targeted set fake the database for checkout. When checkout changes, also run `src/lib/pdfInputs.test.ts` and `src/components/wizard/PermissiveIntake.test.tsx`.
- Read-only review by Gemini, because every Codex account was out of credits. Findings fixed: open checkout page closed on a guess, lost-charge alert and order, card replaced by a late webhook, other writers during a charge.

## Not tested
- **No real Stripe card save or charge.** There is no Stripe test key on this machine.

## Accepted
- A staff edit that lands in the same moment a charge starts is not blocked. The same is true of a dashboard payment, and it can't change the amount.
- If a partner's customer record is deleted in Stripe while a charge is unconfirmed, the draft stays locked and staff get the alert.

## Open
- **Owner:** one real card save and API payment before a partner relies on it; a pilot partner; client consent wording.
- **Next releases:** C webhooks; D CSV export, Form 7004, OpenAPI and test keys.
