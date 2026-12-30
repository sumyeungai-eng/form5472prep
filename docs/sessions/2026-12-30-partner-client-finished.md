# 2026-12-30: "client finished" notice and the link back to the partner's site

Checkout: `~/Developer/f5472-wt/auth-next-redirect`, branch `feat/partner-client-finished` (from `2723992`).
Developer contract: `docs/partners-api.md`, "Selling on your own site".

## What shipped
- **Notice `filing.client_finished`**, sent when a partner's client presses Finish on a draft. The partner still gets the email.
- **`clientFinishedAt`** on a filing in the API: the last time the client pressed Finish.
- **`returnUrl`** on `POST /filings/:id/client-link`: after Finish the client sees "Back to <partner>".
- **`POST /filings/:id/test-client-finished`**, test keys only.
- Migration `20261230120000_partner_client_finished`: `Filing.clientFinishedAt`, `Filing.clientReturnUrl`. Additive.

## Contracts
- `recordClientFinished()` in `src/lib/partner/webhook.ts` is the only writer of `clientFinishedAt` and of notices with status `client_finished`. It works on a `DRAFT` only and never touches `apiStatus()` or `noticedStatus`.
- It locks the partner row before the filing, the same order as `saveWebhook`.
- One undelivered notice per filing: a new Finish or a newer status replaces a waiting one.
- If the record can't be saved, the client sees an error and can press again; no email goes out for that press.
- If only the email fails, and the finish was recorded for a partner with notices on, the client still gets success. Otherwise the error stands, because the email is the partner's only signal.
- `returnUrl` follows the webhook address rules, except that it keeps its `#fragment`. The page also refuses to show any address that is not `https`. There is no automatic redirect.
- Nothing about signing changed. `sign-link` refuses `returnUrl`.

## Not included
- A link back after signing (the signing system is hands-off), a default return address for partners who only use the dashboard, Form 7004 notices, and showing our pages in a frame.

## Evidence
- Related tests, `tsc` and `next build` pass on the final code; CI runs the full suite on push.
- Walk-through on a fresh local database: refused and accepted return addresses, four presses at once (one notice), a press after payment (none), a partner without notices, another partner (404), and the test key.
- The "Back to" button checked in the browser at desktop and phone width.
- Opus reviewed twice, read-only: ship both times. Its two code suggestions are in.

## Not tested
- Delivery of this notice to a real partner server. The sending code is the one already live; only the type and status are new.

## Open
- **Before partners order 2026:** the pre-order hold covers direct customers only, so from 1 January a partner can pay for a full-year 2026 filing that can't be prepared until the 2026 Form 1120 is added.
- A deactivated partner whose email also fails hears nothing about a Finish. Accepted as rare.

## Lane notes
- For this task the owner asked for Codex to build and Opus to review, the reverse of the standing rule.
