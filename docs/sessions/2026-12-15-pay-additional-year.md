# 2026-12-15 — Standalone $99 "additional tax year or amended filing" payment page

## Ownership
- Built in worktree `~/Developer/f5472-wt/pay-extra`, branch `feat/pay-extra`, merged to `main`. Codex Sol (`gpt-6.2-sol`) implemented it; Claude (Opus) planned and verified.
- Files:
  - `src/app/(marketing)/pay/additional-year/**`
  - `src/app/api/pay/additional-year/**`
  - `src/lib/pricing.ts` (2 constants)
  - `src/lib/outbox/{record,tasks,handlers,drain}.ts`
  - `src/app/api/stripe-webhook/route.ts`
  - `src/lib/email.ts` (Idempotency-Key header for one kind)
  - tests

## What shipped
- **Page:** `/pay/additional-year` (noindex, not in the sitemap or IndexNow). The form takes email, LLC name and an optional order reference, then opens Stripe Checkout for $99 USD (branded, English). It is NOT linked to a filing; this was the owner's decision.
  - Thanks page: `/pay/additional-year/thanks`.
- **Webhook:** a session counts as an extra payment only if it has `kind=extra_payment`, `product=additional_year_or_amendment` and NONE of `filingId`/`applicationType`/`applicationId`/`partnerId`.
  - Such a session enqueues outbox task `admin_extra_payment` (dedupe `${session.id}:admin_extra_payment`) in a short transaction, then drains inline.
  - Conflicting metadata raises an `orphaned_payment` staff alert carrying IDs only.
- **Admin email:** one per session, to `ADMIN_EMAIL`, with the amount, label, customer email, LLC name, order ref, session id and payment intent id. Resend `Idempotency-Key` = dedupe key (this kind only).
  - It gets 8 bounded attempts, then `extra_payment_task_failed` staff alert carrying session id, amount and currency only.
- **Reviews:**
  - Round 1: Codex FIX FIRST; Opus SHIP-with-condition. Both said to move the send out of the transaction.
  - Round 2: Codex SHIP, Opus SHIP.
  - Reviews are in `~/Developer/f5472-wt/specs/pay-extra*-{codex,opus}.md` (local).

## Contracts
- Only `/api/pay/additional-year` may set `kind=extra_payment`. Never add `kind` to filing or application checkout metadata.
- No PII in Telegram or logs for this flow; the admin email is the only place customer details go.
- Price is `EXTRA_YEAR_OR_AMENDMENT_CENTS` (9900) in `pricing.ts`. Change it there only.

## Open (P3 follow-ups)
- **Social preview copy:** the pages inherit the homepage Open Graph/Twitter metadata ("15 minutes", filing pricing). Give them neutral payment copy.
- **Stripe error logging:**
  - On a Stripe error, the route logs nothing about it. Log `error.type`/`code`/`statusCode` only.
  - The shared branding fallback (`stripeCheckoutBranding.ts:78`) logs the raw Stripe error. Sanitise it.
- **Wrong refund prompt:** a session with `kind` set plus `filingId`/`applicationType` goes to the orphaned alert, which says "refund in Stripe". Either document that, or route such sessions to the normal branch. It can't happen from our own routes.
- **Unpaid paths:** a `no_payment_required` session with conflicting metadata is acknowledged silently.
- **Owner's call:** should there be a Telegram ping (session id and amount only) on each extra payment? Today it is email only.
- **Matching:** staff match the payment to the order by hand using the admin email.
