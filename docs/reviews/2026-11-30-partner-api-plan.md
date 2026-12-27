# Partner API plan: form5472prep.com (2026-11-30)

**Status:** PLAN, approved in principle by the owner on 2026-11-29 and 2026-11-30. Each stage ships only when tests and build pass and two independent reviews (Codex + Opus) both say SHIP.

**Progress (2026-12-23):** stage 0 (except (a), which is not needed because partner signers are refused) and stage 1 are built; see `docs/sessions/2026-12-23-partner-api.md`. Stage 2, card on file and paid API orders, was built on 2026-12-25 without a `PaymentAttempt` table; see `docs/sessions/2026-12-25-partner-api-payments.md`. Stage 3, webhooks, was built on 2026-12-27 as one event type and one address per partner; see `docs/sessions/2026-12-27-partner-notices.md`. Stage 4, export, Form 7004, OpenAPI file and test keys, was built on 2026-12-27; test filings are hidden drafts instead of test-tier filings, and submitting one never calls Stripe. See `docs/sessions/2026-12-27-partner-api-extras.md`.

**Trigger:** a prospective partner (an LLC-formation company, 50–100 Form 5472 filings a year) asked for volume pricing, an API or webhooks, an export, Form 7004 and E&O insurance.

## Owner decisions
| # | Decision |
|---|---|
| D1 | Every partner pays $50 off each item: Standard $99, Express $149, each extra year $49. Form 7004 stays $19. *(Built: `feat/partner-pricing`.)* |
| D2 | Filings created through the API are paid by **card on file, charged per filing automatically**. The partner saves a card once (Stripe SetupIntent) and each API order is charged off-session. |
| D3 | The API **may** carry the owner's SSN. It is encrypted on arrival with the existing `encryptPii` (`PII_ENCRYPTION_KEY`), never logged, never returned in full (masked last 4 only), and never put in webhooks. |
| D4 | Signing safety: **partner attestation**. No email goes to the client; the white-label rule "we never email your clients" stays. Only the client may sign. The partner must attest to that, and we block the partner's own account from signing. |
| D5 | Order: Stage 0 signing safety → Stage 1 keys + core API → Stage 2 card on file + paid API orders → Stage 3 webhooks → Stage 4 export, 7004 and docs/test mode. |

## Stage 0: partner signing safety (prerequisite)
- **Problem:** a partner mints the client sign link, so the partner can open it and sign. When no client is bound, checkout binds the partner's own email as `Filing.userId`, so the partner's magic link satisfies `/api/filings/[id]/sign`. *(Audit 2026-11-26 P1-5.)*
- **Fixes:**
  - **(a) Partner can't become the client.** Never bind a partner user's email as the filing's client (`checkout/route.ts` ~139). Partner-owned filings stay partner-owned until a client is bound by invite.
  - **(b) Partner accounts can't sign.** `/api/filings/[id]/sign` refuses with 403 when the signer is a partner user or the filing's partner account, whether via session or invite cookie.
  - **(c) Attestation before any sign link.** Before minting, copying or sending a sign link (`partner/filings/[id]/sign-link`, `send-sign-link`), the partner must tick: *"Only my client will sign this return. I will send this link only to my client and will not sign on their behalf."*
    - Store it as a `PartnerAttestation` row (partner, user, filing, text version, IP, UA, at).
    - The API equivalent is a required `attestation: true` field plus the text version.
  - **(d) Signing record.** It notes "signed via partner invite" and references the attestation id. Admin filing view shows it.
- **Verify:**
  - a partner session or partner invite cookie gets 403 at sign;
  - no sign link is issued without an attestation;
  - retail signing is unchanged.

## Stage 1: API keys + core endpoints (`/api/partner/v1/*`)
**Keys**
- Per-partner keys created and revoked in the partner dashboard: `f5p_live_…` and `f5p_test_…` prefixes.
- Only an HMAC/sha256 hash is stored, with a shown prefix and last 4.
- Each key records `lastUsedAt` and is scoped to its partner.
- Rate limit per key, for example 60 requests a minute.
- Every request is logged (`PartnerApiRequest`: key id, route, status, ms), with no bodies.

**Endpoints**
- `POST /filings`: create a draft with client email + LLC/owner data, validated with the existing filing schemas. Warnings never block (house rule). Optional `ssn` per D3. Returns `id`, status, and the warnings list.
- `PATCH /filings/:id`: update a DRAFT. Same schema. Rejected after payment.
- `GET /filings` (filters: `status`, `updated_since`, cursor paging) and `GET /filings/:id`: status and timestamps. No SSN, masked last 4 only.
- `POST /filings/:id/sign-link`: requires attestation (Stage 0). Returns the client sign URL for the partner to deliver.
- `GET /filings/:id/documents/faxed-pdf` and `/fax-receipt`: same gating as the dashboard (owner partner only; 404 until faxed).
- `POST /filings/:id/submit`: Stage 2, pays and submits.

**Rules**
- All responses are JSON.
- Error shape: `{error:{code,message,field?}}`.
- `Idempotency-Key` header is supported on POSTs.

## Stage 2: card on file + paid API orders
- **Saving a card:** the partner dashboard has a "Payment method" page. Stripe SetupIntent creates a Stripe Customer per partner and saves a default PaymentMethod (`Partner.stripeCustomerId`, `defaultPaymentMethodId`).
- **Submitting:** `POST /filings/:id/submit` charges the partner price (D1) off-session via a PaymentIntent (`confirm:true, off_session:true`) with an idempotency key per filing plus the price quote.
- **Price binding:** fixes audit P1-1 for this path. Store the immutable quote (tier, years, amount) on submit and fulfil exactly that scope.
- **Success:** the same fulfilment as today's webhook path (shared function), status → paid.
- **Failure** (`card_declined`, `authentication_required`): the filing stays unpaid with `paymentStatus=failed`, the API returns 402 with the code, a webhook is sent (Stage 3), and the partner is shown a dashboard notice with a "pay now" Checkout link fallback. Never block or lose the draft.
- Stripe webhook handles `payment_intent.succeeded/failed` for these, idempotently.

## Stage 3: webhooks
- **Endpoints:** per-partner endpoint URLs, with a signing secret per endpoint.
- **Events:**
  - `filing.created`, `filing.paid`, `filing.payment_failed`;
  - `filing.ready_to_sign` (reviewed package released);
  - `filing.signed`, `filing.faxed`, `filing.confirmed` (IRS fax confirmation);
  - `filing.fax_failed` (only if partner-relevant; fax failures stay internal per the house rule, so send just "needs attention" with no fax detail; confirm wording).
- **Payload:** `{id, type, created, data:{filing:{id,status,llcName,taxYears,...}}}`. Never SSN, documents or signature data. Document URLs point to the authenticated API.
- **Signing:** `X-F5P-Signature: t=…,v1=HMAC_SHA256(secret, t.body)`, verified with a 5-minute tolerance.
- **Delivery:** an outbox table written in the same transaction as the status change. A cron or worker delivers it with exponential backoff for 24 h. The delivery log is visible in the dashboard, with a "resend" button.

## Stage 4: export, Form 7004, docs, test mode
- **CSV export:** of the partner's filings from the dashboard and `GET /filings.csv`, with no SSN.
- **Form 7004:** partner clients can order it from the dashboard or API, at $19 (D1), on the same card on file.
- **Docs:** a `/partners/api` page plus an OpenAPI spec file.
- **Test mode:** `f5p_test_` keys create test-tier filings that never fax, never charge real money (Stripe test mode), and fire webhooks.

## Cross-cutting rules
- Partner isolation: every query is scoped by the key's `partnerId`, so a filing from another partner returns 404, never 403.
- Never block payment; i18n off; no staff emails to clients; the partner mail guard is unchanged.
- PII: SSN is encrypted and never logged; webhooks carry no PII beyond LLC name and tax years.
- Migrations are additive only, with strictly increasing names.
- Each stage gets a session log and a `docs/partners-api.md` contract update.

## Open questions to check during build
- Whether partner Stripe off-session charges need 3DS often for their card country. The fallback is the checkout link (Stage 2).
- The exact webhook wording for fax failures (house rule: internal only).

## Changes after the Fable second opinion (2026-11-30)
Verdict: **approve with changes**. All accepted. They supersede the stage text above where the two conflict.

**Stage 0 additions**
- **Staff alerts:** move the staff new-order email and push out of `if (filing.user)` in `stripe-webhook/route.ts` (~294). Otherwise an unbound partner filing pays with only a Telegram alert.
- **Rejecting partner emails as the "client":**
  - In `partner/filings/[id]/sign-link` (~43) and in the API `POST /filings`, refuse an email that belongs to the partner's own users.
  - Flag, but do not block, an address on the same domain as the partner.
- **Partner sessions can't sign:** `/api/filings/[id]/sign` refuses whenever a partner session is present. Today an invite cookie skips that check (~44).
- **Signing-link vs signing location:** record the IP and user agent when the link is minted, compare them at signing, and flag a match to admin. Flag only, never block.

**New Stage 1.5: extract fulfilment before any charging (the biggest risk if skipped)**
- Move the inline fulfilment out of `stripe-webhook/route.ts` (~153–396) into `fulfilPaidFiling(filingId, {paymentIntentId, amountCents, quote})`.
- It must be resumable (audit P2-10), with retail regression tests.
- Checkout and API orders then share one money path.
- Merge `feat/partner-pricing` first, so one quote function feeds both.

**Stage 2 corrections**
- **Payment attempts:** create a `PaymentAttempt` row per attempt and use its id as the Stripe idempotency key. Do not key on the filing + quote, because Stripe replays a cached decline for 24 h.
- **Claim before charging:** take a conditional DB claim before calling Stripe.
- **Fallback checkout:** cancel the failed PaymentIntent before minting the fallback Checkout link.
- **Webhook events:** handle `payment_intent.*` only for PaymentIntents tagged as API orders (metadata). Checkout emits those events too.
- **Freeze at submit:**
  - Store the immutable quote and lock draft edits BEFORE charging.
  - Run the same completeness logic as checkout. Owner decision P2-11 (block vs warn) applies to both paths identically.

**Stage 3 correction**
- **State-diff, not an outbox:** status is written at about 40 sites, so a transactional outbox would miss writers.
- Add `Filing.webhookNotifiedStatus`. A `*/5` cron compares it with the current status, enqueues events and delivers them with retries. That is adequate at partner volumes.

**Revised stage order:** 0 signing safety → (pricing merged) → 1 keys + core read and create → 1.5 fulfilment extraction → 2 card on file + submit → 3 webhooks → 4 export, Form 7004, docs and test mode.
