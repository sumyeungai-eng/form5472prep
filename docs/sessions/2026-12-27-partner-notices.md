# 2026-12-27: partner API, release C (status notices, "webhooks")

Checkout: `~/Developer/f5472-wt/auth-next-redirect`, branch `feat/partner-webhooks` (from `868064c`).
Plan: `docs/reviews/2026-11-30-partner-api-plan.md`. Developer contract: `docs/partners-api.md`.

## What shipped
- **`/partner/api`, "Status notices":** a partner saves one https address, sees the signing secret once, sends a test notice, sees the latest notices, undelivered first, and can book all undelivered ones again.
- **Cron `/api/cron/partner-notices`, every 5 minutes:** finds filings whose API status changed, queues a notice for each, sends what is due.
- Migration `20261227090000_partner_notices`: `Partner.webhookUrl` and `webhookSecret`, `Filing.noticedStatus`, new table `PartnerNotice`. Additive.

## Contracts
- The cron compares `apiStatus()` with `Filing.noticedStatus` (null means draft). Code that changes a filing knows nothing about notices, so signing, faxing and staff actions are unchanged. If `apiStatus()` changes meaning, partners get notices for every filing it moves.
- `noticedStatus` is written with raw SQL so `updatedAt` stays the same. Partners list filings by `updatedAt`.
- A notice carries the filing id, status, LLC name and tax years. Nothing else may be added without an owner decision.
- One undelivered notice per filing: a newer status replaces it.
- 8 tries over about 23 hours. The next try is booked before sending, so a crash delays a notice and never loses it. Only a due notice can be claimed, and the address and secret are read after the claim. After the last try staff get a cron alert and the partner can press "Send all undelivered again".
- One run sends up to 50 notices, 25 per partner. Turning notices on starts from today's statuses. Changing the address keeps waiting notices.
- Addresses: a named https host on port 443. `publicLookup` checks the IP address while connecting; keep it on any new request to an address a partner typed. Redirects are not followed and the answer's text is never read, stored or shown.
- The secret is stored with `encryptPii` (`PII_ENCRYPTION_KEY`). Without that key the page answers 503.
- Partner with notices on and `active: false`: nothing is queued or sent.

## Evidence
- Local run on embedded Postgres with a stand-in for the partner's server, 31 checks: turning on, test notice checked with the code sample from the page, three cron runs at once, 500, dropped line, unexpected upgrade, giving up, sending again, new secret, turning off and on (also at the same moment), another partner, private addresses. One real internet connection (example.com answered 405, as expected).
- Page checked at desktop and phone width.
- 879 targeted tests, `tsc --noEmit`, `next build`; all migrations applied to an empty database.
- Codex (sol) read-only review, three passes, last verdict SHIP.
- When running cron tests, leave `DATABASE_URL` unset; a local address in the shell makes 11 unrelated ones fail.

## Accepted
- A notice already on its way when the address changes or notices are turned off may still arrive. The page says so.
- Turning notices off and on during a scan, while staff also change that filing, can send one outdated status.
- If the cron picks up a test notice first, the button can say "Not sent" although it arrives.

## Not tested
- Delivery to a real partner's server from production.

## Open
- **Owner:** a pilot partner; one real card save and API payment (from release B); client consent wording.
- **Next release:** D: CSV export, Form 7004, OpenAPI and test keys.
- `queueNotices()` reads every filing of partners with notices on. Filter it when a partner has thousands.
