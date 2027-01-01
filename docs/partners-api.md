# Partner API (v1)

For partner developers. The same guide, with your base URL filled in, is at `/partner/api` when you are signed in.
Keep both in step with the code.

- **Base URL:** `https://www.form5472prep.com/api/partner/v1`
- **Sign in:** create a key at `/partner/api` and send `Authorization: Bearer f5p_live_...`. A key is shown once.
  Revoking it works straight away. Keep it on your server.
- **Test keys:** a key that starts with `f5p_test_` makes test filings only. See "Test keys" below.
- **OpenAPI file:** <https://www.form5472prep.com/partner-openapi.json> describes every call for your tools.
- **Format:** JSON. Dates `YYYY-MM-DD`. Yearly amounts are U.S. dollars; transaction `amountCents` is cents.
- **Limit:** 60 requests a minute per key. After that: status 429 with `Retry-After` in seconds. For each filing or Form 7004 order, `submit` can be sent 10 times an hour, and an SSN 10 times an hour (429 without `Retry-After`).

## Endpoints

| Call | What it does |
|---|---|
| `POST /filings` | Starts a draft. Needs `clientEmail` (your client's, not yours). Send `Idempotency-Key` (up to 200 characters) so a retry returns the first filing, with status 200 instead of 201 and no `warnings`. If the first request is still being saved you get 409: try again. |
| `GET /filings` | Your filings, oldest change first. `updatedSince`, `limit` (1 to 100, default 50), `cursor` (the `nextCursor` of the page before; null on the last page). When checking for changes, set `updatedSince` to 5 minutes before your last check and ignore repeats, because a change can appear a moment after its `updatedAt`. |
| `GET /filings/:id` | One filing. |
| `PATCH /filings/:id` | Changes a draft. Send only what changes. Not possible after payment (409). |
| `POST /filings/:id/submit` | Charges your saved card and submits the filing. Needs `priceCents`. See "Paying" below. |
| `POST /filings/:id/client-link` | A link for the client to fill in the draft. `clientEmail` as for the sign link. Optional `returnUrl` adds a button back to your site after Finish. |
| `POST /filings/:id/sign-link` | A link for the client to check and sign. Only while `ready_to_sign`. Needs `attestation` (below). `clientEmail` is required when the filing's `clientEmail` is null, otherwise optional. |
| `POST /filings/:id/owner-ssn` | `{ "ssn": "..." }`, only after payment and only if the owner has a U.S. SSN. Stored encrypted. Answers show only the last 4 digits. The filed return (`faxed-pdf`) shows the full number, as the IRS requires, so store that file with care. |
| `GET /filings/:id/documents/faxed-pdf` | The filed return (PDF), once confirmed. |
| `GET /filings/:id/documents/fax-receipt` | The IRS fax receipt (PDF). |
| `GET /filings.csv` | All your filings, newest first, for a spreadsheet. Never any part of an SSN. The dashboard has the same file under "Download all (CSV)". |
| `POST /filings/:id/test-advance` | Test keys only. Moves a submitted test filing to its next status. |
| `POST /filings/:id/test-client-finished` | Test keys only. Simulates Finish on a draft and returns the filing. Returns 409 after the draft moves on and 404 with a live key. |
| `POST /extensions` | Starts a Form 7004 order. See "Form 7004 extensions" below. |
| `GET /extensions`, `GET /extensions/:id` | Your Form 7004 orders, with the same options as `GET /filings`, or one of them. |
| `POST /extensions/:id/submit` | Charges your saved card. Needs `priceCents`. |
| `GET /extensions/:id/documents/form-7004`, `.../fax-receipt` | The faxed form and its receipt (PDF), once `confirmed`. |

Links work for 14 days. A new link replaces the last one for that filing.

On `client-link`, `returnUrl` must be a named public HTTPS address on port 443, at most 500 characters, with no
IP address or credentials. A `#fragment` is kept. Send null to remove the button or leave the field out to keep the
saved address. Sending `returnUrl` to `sign-link` returns 400.

## Selling on your own site

1. Create a draft with `POST /filings`.
2. Call `client-link` with `returnUrl` and give your client the intake link.
3. Wait for `filing.client_finished`. Your client can still edit the draft after finishing, until it is paid.
4. Read the filing and check `missing` for details you may want to collect.
5. Call `submit` with the filing's `priceCents` to pay and start preparation.
6. Wait for `ready_to_sign`, then call `sign-link` with the attestation and give the link to your client.
7. Wait for `confirmed`, then download the filed PDF and fax receipt.

## A filing

`id`, `test`, `status`, `clientEmail`, `llcName`, `llcEin`, `ownerName`, `taxYears`, `tier`, `priceCents`, `missing`,
`ownerSsnLast4`, `clientFinishedAt`, `paidAt`, `signedAt`, `faxedAt`, `createdAt`, `updatedAt`, `dashboardUrl`.

- `missing`: draft fields still to complete. `warnings` (on create and update): values to check.
  Neither stops payment; our team follows up after it.
- `clientEmail`: null when no client has been added yet.
- `clientFinishedAt`: date and time of the latest Finish on the draft, or null until then.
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
- **409 with `field: "taxYears"`:** the filing has a tax year we can't prepare yet, because the IRS hasn't released that
  year's Form 1120. Nothing was charged and the draft stays. For 2026 we expect this to end in January 2027; then send
  `submit` again. An LLC that closed before December 31 of that year doesn't have to wait: `PATCH` the
  draft with `{"isFinalReturn": true, "dissolvedAt": "2026-10-01"}` and the real closing date. One that closed on
  December 31 does. Without a saved card, a live key gets the "Save a card first" answer before this one. Test keys
  get the same `taxYears` answer.
- **402 `payment_failed`:** the card was refused, or the bank wants the cardholder's approval. Nothing was charged and
  the filing is still a draft. Pay on the dashboard, or save another card and send it again.
- **409 "still being confirmed", 500, or no answer:** send the same request again in 2 minutes. If the first one was
  paid, we find that payment instead of charging again. If nobody asks, we check by ourselves within about 10 minutes.

Allow 60 seconds for the answer. While a payment is being confirmed the draft can't be changed, deleted or paid on the
dashboard. After payment the details can't be changed through the API.

## Form 7004 extensions

$19 per LLC, per tax year. `POST /extensions` takes `llcName`, `llcEin`, `llcAddress`, `llcCity`, `llcState`, `llcZip`,
`taxYear` and `notes`, all optional. What is missing is listed in `missing`; it never stops payment, and our team asks you
for it. `Idempotency-Key` works as for a filing. Then `POST /extensions/:id/submit` with `{ "priceCents": 1900 }`, with the
same answers as for a filing. A tax year whose Form 7004 deadline has passed can't be paid for (409).

- Statuses: `draft`, `in_review`, `faxed`, `confirmed`, `cancelled`. The client has nothing to sign.
- We fax within 2 business days. For a tax year that hasn't ended, we fax in the first business days after January 1.
- Every email about the order goes to you, never to your client.
- An order can't be changed or deleted through the API. An unpaid one costs nothing. After payment, email us.
- Status notices don't cover these orders. Check them with `GET /extensions?updatedSince=...`.
- The dashboard page is `/partner/extensions`.

## Test keys

Create one at `/partner/api`. Use the same calls as for real filings:

1. `POST /filings`, `PATCH` and `client-link` work as usual. Call `test-client-finished` while the filing is a draft to record Finish and queue the notice. Nobody is emailed.
2. `submit` checks `priceCents` and moves the filing to `in_review`. No card is needed or charged.
3. `POST /filings/:id/test-advance` moves it on, one status per call: `ready_to_sign`, `signed`, `faxed`, `confirmed`.
4. `sign-link` needs the same `attestation`, but the link opens the guide. Documents are a one-page sample, once `confirmed`.

- A test filing has `"test": true` and is not in your list of filings on the dashboard. A live key can't see it, and a test key sees only test filings.
- Status notices are sent for test filings, with `"test": true` inside `filing`.
- `paidAt`, `signedAt` and `faxedAt` stay null.
- Use made-up details. A test SSN is checked and not kept.
- Form 7004 orders need a live key (403 with a test key).

## Signing

Only the client may sign. Asking for a sign link needs `"attestation": "2026-12-23"`, which confirms:

> Only my client will sign this return. I will send this link only to my client and will not sign on their behalf.

We record who confirmed it and when. A browser signed in to the partner account can't sign.

## Status notices (webhooks)

Turn them on at `/partner/api` with an `https://` address on your own domain. We send a POST there within about 5 minutes
when a filing's status changes or when your client finishes the draft:

```json
{
  "id": "NOTICE_ID",
  "type": "filing.status_changed",
  "createdAt": "2027-01-15T10:05:00.000Z",
  "data": { "filing": { "id": "FILING_ID", "test": false, "status": "ready_to_sign", "llcName": "Example LLC", "taxYears": [2025] } }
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
- **`filing.client_finished`** has the same fields as the example, with `data.filing.status` set to `draft`.
  A later Finish replaces a waiting notice and sends a new one if the previous one was delivered.
  A newer status notice can replace a waiting Finish notice.
- **Ignore repeats by `id`.** The same notice can arrive twice.
- `type` is `test` for a test notice, which is sent once. Ignore types you don't know.
- Your server needs an IPv4 address and the normal https port (443).
- Turning notices on starts from today: filings that already moved are not reported.

## Errors

`{"error": {"code": "invalid_request", "message": "...", "field": "clientEmail"}}` (`field` only when one field is at fault).
Codes: `invalid_request` 400, `unauthorized` 401, `payment_failed` 402, `forbidden` 403, `not_found` 404 (also for a filing that isn't yours),
`conflict` 409, `too_large` 413, `rate_limited` 429, `internal_error` 500.

## Not in this version

Deleting a draft (do that on the dashboard), and status notices for Form 7004 orders.
