# 2026-11-30: Partner pricing ($50 off each item) and the partner API plan

**Trigger:** a partner lead, a Wyoming/Delaware LLC-formation firm expecting 50–100 filings a year. They asked for:
- volume pricing;
- an API and webhooks;
- E&O insurance;
- Form 7004.

**Owner decision (2026-11-29):** every partner gets $50 off each item:
- Standard $99;
- Express $149;
- each extra past year $49.

Form 7004 stays $19. Retail, EIN and ITIN prices are unchanged.

## Ownership
| Worktree | Branch | State |
|---|---|---|
| `~/Developer/f5472-wt/partner-price` | `feat/partner-pricing` | merged to main |

## What shipped (`9cf645f`…`6d1039d`, rebased)
- **Pricing helpers.** `src/lib/pricing.ts` gains `PARTNER_DISCOUNT_PER_ITEM_CENTS`, `partnerDiscountCents(years)` and `partnerTotalPriceCents(tier, years)`.
- **Checkout.** A partner filing (`partnerId` set) pays the retail price minus the larger of the partner discount and any promo. Discounts never stack.
  - The discount goes through the existing Stripe coupon path: `f5472_partner_<cents>` / `f5472_promo50_<cents>`.
  - Coupon creation is idempotent: `resource_already_exists` counts as success.
  - The checkout idempotency key is now v4.
- **Draft PATCH.** It stores the partner or retail expected amount, recomputed on a tier-only change as well.
- **Displays.** Partner prices appear on the partner dashboard, in the new-filing flow and the wizard summary, on `/partners`, and on the accountants services page. The prices come from constants.
- **Confirmation email.** Partner rows now reconcile to the amount charged:
  - retail rows when the charge equals the retail total;
  - partner rows when it equals the partner total;
  - otherwise partner rows plus one Adjustment/Discount row.

  Retail emails are byte-identical.
- **Overpayment alert.** If a partner pays more than the partner charge (a retail checkout session opened before this deploy, which lives up to 24 h), the order is fulfilled normally. Staff get an `admin_` email plus a Telegram message reading "Partner overpaid $X, refund the difference". The Telegram message carries no customer text.
- **Verification.** Full vitest: 5369 passed after the rebase. `tsc` clean. `next build` exit 0.
- **Review.** Two independent reviews (Codex and Opus) over three rounds. The final verdict from both was SHIP.

## Contracts
- Partner price = retail minus 5000 cents × tax years. Keep every display and email derived from the `pricing.ts` helpers.
- Never stack the partner and promo discounts.

## Open
**Owner**
- Reply to the partner lead. A draft was given in chat; it has an insurance placeholder.
- Refund any "Partner overpaid" alert that fires in the first 24 h.

**Next: partner API.** Plan: `docs/reviews/2026-11-30-partner-api-plan.md`. It was approved with changes by a Fable second opinion; those changes are appended to the plan.
- **Owner decisions:**
  - card on file, charged per filing;
  - the API may carry the SSN, encrypted;
  - partner attestation for signing (no email to the client).
- **Stage order:**
  1. Stage 0, signing safety.
  2. Stage 1, keys and core API.
  3. Stage 1.5, extract fulfilment.
  4. Stage 2, card on file.
  5. Stage 3, webhooks.
  6. Stage 4, export, Form 7004, docs and test mode.

**P3 follow-ups**
- A partner's $0 test order email shows "$99 / Discount -$99".
- The new email row labels are English-only.
