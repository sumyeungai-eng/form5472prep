# Session log: 2026-12-25, email delivery results switched on

**Checkout:** `~/Developer/f5472-wt/prepaid-draft`, pushed to `main`. Docs only, no code change.
**Owner ask:** check that customers receive the fax confirmation and other emails.

## What was found
- All 26 delivered orders in the admin list have one `fax_delivered` email logged.
- Resend, last 30 days: 116 emails, one permanent bounce (a partner applicant's mistyped or closed address), no spam complaints.
- SPF, DKIM and DMARC records are in place.
- Every `EmailLog` row said "sent": `RESEND_WEBHOOK_SECRET` was never set, so `/api/resend-webhook` answered 503 and bounces never showed in admin.

## What changed (settings, not code)
- Resend webhook endpoint is `https://www.form5472prep.com/api/resend-webhook` with `email.delivered`, `email.bounced`, `email.complained`, `email.delivery_delayed`.
- The owner saved `RESEND_WEBHOOK_SECRET` in Vercel (Production). This push redeploys so the site reads it.

## Contracts
- The Resend plan allows one webhook endpoint. Do not repoint it.
- Rotating the signing secret in Resend means updating Vercel and redeploying.
- Emails sent before this release stay "sent"; Resend does not send old events again.

## Open
- Owner decision: a staff alert when a customer's email bounces. Today the result only shows on the order page.
- Follow-up: `email.suppressed` (address blocked after an earlier bounce) is not mapped in `src/lib/resendWebhook.ts`, so such an email stays "sent".
