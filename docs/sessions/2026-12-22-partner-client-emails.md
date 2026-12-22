# 2026-12-22: partners can email links to their clients (stage 2)

Checkout: `~/Developer/f5472-wt/auth-next-redirect`, branch `feat/partner-client-emails` (from `9bf58fb`).

## What shipped
- `/partner/branding` has a switch "Let me email links to my clients from here" (`Partner.clientEmailsEnabled`, default off). Hidden while `PARTNER_MAIL_FROM` is unset, which is the case in production today, so nothing is visible yet.
- With it on, each filing on `/partner` has "Email link" next to "Copy link". It sends the intake or sign link in the partner's name, with their logo, colour and contact line. Replies go to the partner.
- `src/lib/partner/clientLinkEmail.ts` is the only code that mails a partner's client. It replaced `sendClientIntakeEmail` (no longer reachable) and its messages.

## Contracts
- Sends only if the partner is active and opted in, the sender is set and is not a form5472prep address, and the link opens on the partner's own or the neutral address. Otherwise it throws and nothing goes out.
- Log kinds are `partner_client_link_edit` and `partner_client_link_sign`. They pass the client mail guard by the `partner_` prefix; everything else about a partner's filing still follows `clientMail.ts`.
- About 100 such emails per partner per day, to protect the shared Resend account.
- The signing routes were not edited. `send-sign-link` still calls `sendMagicLinkEmail`, which hands `/invite/` links to `clientLinkEmail.ts`.
- Every new link replaces the last one for that filing (existing behaviour).

## To switch it on (owner)
1. Choose a neutral domain, add it in Resend, add the DNS records, keep click and open tracking off.
2. Set `PARTNER_MAIL_FROM` (for example `notices@<domain>`) in Vercel production and redeploy.
3. In the same release, change the public wording that says we never email a partner's clients: `/partners` page and form, `src/lib/services-pages.ts` (and its test), `src/lib/llms.ts`, `docs/COWORK-UPDATES.md`.
4. Send one real email to ourselves and read its headers.

## Evidence
- Local run on embedded Postgres in the browser: switch on, both emails produced from the dashboard, both links pass `scripts/partner-leak-scan.mjs`, a filing staff have not released is refused.
- Targeted vitest, `tsc --noEmit` and `next build` pass.
- Codex read-only review: findings fixed, except a missing Resend key in production, which would stop all mail on the site.

## Not done
- Automatic emails to clients (ready to sign, faxed) still go to the partner. Partners are not told when an email bounces; staff see it in the filing's email log.
- Not tested through Resend itself: there is no sender yet.
