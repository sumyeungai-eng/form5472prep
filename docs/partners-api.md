# Partner API (v1)

For partner developers. The same guide, with your base URL filled in, is at `/partner/api` when you are signed in.
Keep both in step with the code.

- **Base URL:** `https://www.form5472prep.com/api/partner/v1`
- **Sign in:** create a key at `/partner/api` and send `Authorization: Bearer f5p_live_...`. A key is shown once.
  Revoking it works straight away. Keep it on your server.
- **Format:** JSON. Dates `YYYY-MM-DD`. Yearly amounts are U.S. dollars; transaction `amountCents` is cents.
- **Limit:** 60 requests a minute per key. After that: status 429 with `Retry-After` in seconds. For each filing, an SSN can be sent 10 times an hour and `submit` 10 times an hour (429 without `Retry-After`).

## Endpoints

| Call | What it does |
|---|---|
| `POST /filings` | Starts a draft. Needs `clientEmail` (your client's, not yours). Send `Idempotency-Key` (up to 200 characters) so a retry returns the first filing, with status 200 instead of 201 and no `warnings`. If the first request is still being saved you get 409: try again. |
| `GET /filings` | Your filings, oldest change first. `updatedSince`, `limit` (1 to 100, default 50), `cursor` (the `nextCursor` of the page before; null on the last page). When checking for changes, set `updatedSince` to 5 minutes before your last check and ignore repeats, because a change can appear a moment after its `updatedAt`. |
| `GET /filings/:id` | One filing. |
| `PATCH /filings/:id` | Changes a draft. Send only what changes. Not possible after payment (409). |
| `POST /filings/:id/submit` | Charges your saved card and submits the filing. Needs `priceCents`. See "Paying" below. |
| `POST /filings/:id/client-link` | A link for the client to fill in the draft. `clientEmail` as for the sign link. |
| `POST /filings/:id/sign-link` | A link for the client to check and sign. Only while `ready_to_sign`. Needs `attestation` (below). `clientEmail` is required when the filing's `clientEmail` is null, otherwise optional. |
| `POST /filings/:id/owner-ssn` | `{ "ssn": "..." }`, only after payment and only if the owner has a U.S. SSN. Stored encrypted. Only the last 4 digits ever come back. |
| `GET /filings/:id/documents/faxed-pdf` | The filed return (PDF), once confirmed. |
| `GET /filings/:id/documents/fax-receipt` | The IRS fax receipt (PDF). |

Links work for 14 days. A new link replaces the last one for that filing.

## A filing

`id`, `status`, `clientEmail`, `llcName`, `llcEin`, `ownerName`, `taxYears`, `tier`, `priceCents`, `missing`,
`ownerSsnLast4`, `paidAt`, `signedAt`, `faxedAt`, `createdAt`, `updatedAt`, `dashboardUrl`.

- `missing`: draft fields still to complete. `warnings` (on create and update): values to check.
  Neither stops payment; our team follows up after it.
- `clientEmail`: null when no client has been added yet.
- `priceCents`: the partner price for the tier and years on the draft.

| Status | Meaning |
|---|---|
| `draft` | Not paid. Submit it, or pay for it on the dashboard, at `dashboardUrl`. |
| `in_review` | Paid. We are preparing and checking the return. |
| `ready_to_sign` | Send the client a sign link. |
| `signed` | The client signed. We fax it next. |
| `faxed` | Being faxed to the IRS. |
| `confirmed` | The IRS fax line confirmed delivery. The return can be downloaded; the fax receipt can take a few minutes more. |

## Fields you can send

`clientEmail`, `tier` (`standard` or `express`), `taxYears`, `isFinalReturn`, `dissolvedAt`.

LLC: `llcName`, `llcEin`, `llcAddress`, `llcCity`, `llcState`, `llcZip`, `llcCountry`, `llcCountryBusiness`,
`llcFormationState`, `llcDateIncorporated`, `llcBusinessActivity`, `llcBusinessCode`, `llcMemberCount`.

Owner: `ownerName`, `ownerAddressStreet`, `ownerAddressCity`, `ownerAddressState`, `ownerAddressPostal`,
`ownerAddressCountry`, `ownerCountryCitizenship`, `ownerCountryTaxResidence`, `ownerCountryBusiness`, `ownerHasFtin`,
`ownerFtin`, `ownerItin`, `ownerReferenceId`.

`yearData`: a list with one object per year: `taxYear`, `totalAssetsYearEnd`, `contributions`, `distributions`,
`noReportableTransactions`, and `reportableTransactions` (a list of `date`, `description`, `amountCents`, `category`).
Categories: `contribution`, `distribution`, `loan_from_owner`, `loan_from_owner_repaid`, `loan_to_owner`,
`loan_to_owner_repaid`.

The transactions you send replace the ones saved for that year; an empty list clears them. `contributions` and
`distributions` follow the list unless you send them too.

An unknown field is refused with its name in `error.field`.

## Paying

Save a card at `/partner/api` first. Stripe keeps the card details; we store only a reference, the card type, last 4
digits and expiry. Then send `POST /filings/:id/submit` with `{ "priceCents": 9900 }`, the price the filing shows.

- **200:** paid and submitted. The answer is the filing. Sending it again returns the filing and charges nothing.
- **409 with `field: "priceCents"`:** the price is different. Nothing was charged. The message has the current price.
- **402 `payment_failed`:** the card was refused, or the bank wants the cardholder's approval. Nothing was charged and
  the filing is still a draft. Pay on the dashboard, or save another card and send it again.
- **409 "still being confirmed", 500, or no answer:** send the same request again in 2 minutes. If the first one was
  paid, we find that payment instead of charging again. If nobody asks, we check by ourselves within about 10 minutes.

Allow 60 seconds for the answer. While a payment is being confirmed the draft can't be changed, deleted or paid on the
dashboard. After payment the details can't be changed through the API.

## Signing

Only the client may sign. Asking for a sign link needs `"attestation": "2026-12-23"`, which confirms:

> Only my client will sign this return. I will send this link only to my client and will not sign on their behalf.

We record who confirmed it and when. A browser signed in to the partner account can't sign.

## Status notices (webhooks)

Turn them on at `/partner/api` with an `https://` address on your own domain. We send a POST there when a filing's status
changes, within about 5 minutes:

```json
{
  "id": "NOTICE_ID",
  "type": "filing.status_changed",
  "createdAt": "2027-01-15T10:05:00.000Z",
  "data": { "filing": { "id": "FILING_ID", "status": "ready_to_sign", "llcName": "Example LLC", "taxYears": [2025] } }
}
```

- **Check the signature.** `X-F5P-Signature: t=<unix seconds>,v1=<hex>`, where `v1` is HMAC-SHA256 of `t + "." + body` with
  your signing secret. Use the exact text you received, and refuse a `t` more than 5 minutes old. `/partner/api` has a
  Node.js example. The secret is shown once; saving the address again makes a new one and the old one stops working.
- **Answer with a 2xx status within 10 seconds.** Anything else, a redirect included, is tried again: up to 8 tries over
  about 23 hours. After that, use "Send all undelivered again" on `/partner/api`, or read the filing.
- **Up to 25 notices go out every 5 minutes.** A larger batch takes a few rounds.
- **Only the latest status is sent.** If a filing moves twice between checks, or moves on while a notice is waiting, you
  hear only the newest status. A status can also go back, for example when a corrected return must be signed again.
- **Ignore repeats by `id`.** The same notice can arrive twice.
- `type` is `test` for a test notice, which is sent once. Ignore types you don't know.
- Your server needs an IPv4 address and the normal https port (443).
- Turning notices on starts from today: filings that already moved are not reported.

## Errors

`{"error": {"code": "invalid_request", "message": "...", "field": "clientEmail"}}` (`field` only when one field is at fault).
Codes: `invalid_request` 400, `unauthorized` 401, `payment_failed` 402, `forbidden` 403, `not_found` 404 (also for a filing that isn't yours),
`conflict` 409, `too_large` 413, `rate_limited` 429, `internal_error` 500.

## Not in this version

Test keys, deleting a draft and Form 7004. Delete a draft on the dashboard.
