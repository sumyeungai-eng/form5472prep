# 2026-12-23: partner API, release A (keys, filings, links, documents) and signing safety

Checkout: `~/Developer/f5472-wt/auth-next-redirect`, branch `feat/partner-api` (from `5d660cb`).
Plan: `docs/reviews/2026-11-30-partner-api-plan.md`. Developer contract: `docs/partners-api.md`.

## What shipped
- **Signing safety (plan stage 0, the owner's go-ahead on 2026-12-23).** The partner who created a filing can never sign it, by portal session, by an account on the partner's email, or with the client's own link. Every sign link (dashboard or API) needs the partner's confirmation, saved as a `PartnerAttestation` row and shown to staff on the filing page with flags for a shared network or email domain.
- **Keys** at `/partner/api`: create (shown once, stored as a hash), revoke, up to 5.
- **`/api/partner/v1`**: create, list, read and update filings; client link, sign link, owner SSN after payment; faxed PDF and fax receipt.
- Migration `20261223090000_partner_api`: three new tables, one nullable column on `Filing`, one unique index. Additive.

## Contracts
- `partnerApi()` in `src/lib/partner/api.ts` wraps every v1 handler: key check, 60 calls a minute, one `PartnerApiRequest` row (route, status, time; never a body), one error shape. Log an error's name only, since database errors can repeat client data.
- The key's partner is set with `asPartner()`; `getCurrentPartner()` returns it. The v1 routes call the dashboard's routes, so ownership and validation have one home. Each v1 handler calls `ownFiling()` first; another partner's filing is a 404.
- `recordAttestation()` runs after the link is made and before it is shown, so every row belongs to a real link. `linkCreatedAt` equals `Filing.inviteCreatedAt`, which is how staff see the promise for the link that was used.
- An SSN entered by a partner (dashboard or API) is now logged as the partner's, not the client's.
- In the API a transaction list is the whole list (`wholeTransactionList`); on the dashboard an empty list keeps the saved one.
- `apiFiling()` is an explicit list. Never return a Prisma row.
- The SSN is refused on a draft (existing rule) and taken by `POST /filings/:id/owner-ssn` after payment. This differs from D3's wording ("on POST /filings").
- Changing the promise text means a new `ATTESTATION_VERSION`; API partners must then send the new one.
- The rest of the signing system (place-signature, upload-signed, the client's own signing) is unchanged.

- A repeated create (same `Idempotency-Key`) returns the first filing without `warnings`. While the first is still saving it is a 409; after 5 minutes the repeat finishes a cut-off one.

## Evidence
- Local run on embedded Postgres: key created and revoked in the browser; every endpoint through curl, with a second partner getting 404 on all of them; four simultaneous creates; the partner refused at signing with the client's own link and the client let through; the confirmation shown to staff.
- 597 targeted tests, `tsc --noEmit`, `next build`; all migrations applied to an empty database.
- Codex read-only review in four passes, last verdict SHIP. A full signature and fax were not repeated locally, since they need the live file storage.

## Decided not to do
- Plan stage 0 (a), not binding a partner's email at checkout: payment mail needs that user, and refusing partner signers covers the risk.

## Open
- **Next releases:** B card on file and `POST /filings/:id/submit`; C webhooks; D CSV export, Form 7004, OpenAPI and test keys.
- **Owner:** a pilot partner; the client consent wording for sharing tax data with a partner's system.
- Request rows are not pruned yet.
