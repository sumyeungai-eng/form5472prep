# Session log: 2026-12-25, email delivery results switched on

**Checkout:** `~/Developer/f5472-wt/prepaid-draft`, pushed to `main`. The first push was docs only; the second added the bounce alert.
**Owner ask:** check that customers receive the fax confirmation and other emails.

## What was found
- All 26 delivered orders in the admin list have one `fax_delivered` email logged.
- Resend, last 30 days: 116 emails, one permanent bounce (a partner applicant's mistyped or closed address), no spam complaints.
- SPF, DKIM and DMARC records are in place.
- Every `EmailLog` row said "sent": `RESEND_WEBHOOK_SECRET` was never set, so `/api/resend-webhook` answered 503 and bounces never showed in admin.

## What changed (settings, not code)
- Resend webhook endpoint is `https://www.form5472prep.com/api/resend-webhook` with `email.delivered`, `email.bounced`, `email.complained`, `email.delivery_delayed`.
- The owner saved `RESEND_WEBHOOK_SECRET` in Vercel (Production). This push redeploys so the site reads it.

## Bounce alert (owner approved)
- `src/lib/resendWebhook.ts` `alertBounce` + `src/app/api/resend-webhook/route.ts`: a bounce sends one Telegram message with the email kind and the order link (or the Resend link when there is no filing).
- Never put the address, subject or bounce text in it. If Telegram fails the route answers 503 so Resend sends the event again; `notifyOnce` stops duplicates for one hour.
- Verified live: Resend re-sent the 27 November bounce and the site answered `applied: true, status: bounced`.

## Contracts
- The Resend plan allows one webhook endpoint. Do not repoint it.
- Rotating the signing secret in Resend means updating Vercel and redeploying.
- Emails sent before this release stay "sent"; Resend does not send old events again.

## Open
- Follow-up: `email.suppressed` (address blocked after an earlier bounce) is not mapped in `src/lib/resendWebhook.ts`, so such an email stays "sent".
