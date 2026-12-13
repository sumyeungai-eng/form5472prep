# Optional post-payment discovery question

## Customer experience

Show a small, dismissible card below the payment status on the retail filing detail screen after the server verifies payment. Checkout returns to `/filings/[id]?paid=1`. Reuse the filing page's verified payment state, which incorporates the Stripe webhook or the existing server-side Stripe check. The query parameter is only a return hint. The separate `/filings/[id]/confirmation` route is the printable proof-of-filing screen. [Filing detail page](../../../src/app/(app)/filings/%5Bid%5D/page.tsx) · [Proof-of-filing page](../../../src/app/(app)/filings/%5Bid%5D/confirmation/page.tsx)

**How did you find us?**

Offer **AI search**, **Google**, **Referral** and **Other**, plus a visible **Skip** action. For AI search, offer an optional engine choice such as ChatGPT, Claude, Gemini, Perplexity, Google AI Mode or Other. “Save answer” saves the selected source even when the engine is blank. Customers can leave the page, check status or use any filing action while the card is open or while it saves.

## Eligibility and storage

- Show the card for a newly eligible, verified paid retail order. Exclude partner-owned filings, partner portal journeys, linked returns under an existing order and test orders. Apply the same eligibility and filing-access checks when saving.
- Store one first-party record per eligible paid order, keyed by the primary filing ID. Keep the source enum, optional AI engine enum and timestamp. An explicit skip can persist dismissal and is counted separately from a response. The form collects zero free text, documents or tax details.
- Use an independent save request and an idempotent write keyed by the order. Reloads, retries and multiple tabs should leave a single record. Render confirmation and filing actions independently of the survey. If survey state fails to load, omit the card. A failed save can offer retry or Skip without affecting the order, receipt or filing actions.

## Measurement and acceptance

For each eligible paid-order cohort, show distinct orders, answered orders and response coverage (`answered ÷ eligible`). Report skips separately and show the count that selected AI search as self-reported AI-assisted purchases. Use the existing traffic report for directly attributed AI visits, starts and paid filings. To compare the two purchase signals, join on the primary filing ID within the same cohort and show the overlap. Compute a combined unique count only where the order-level join is available. Preserve existing first-touch and funnel-source attribution. [Traffic report](../../../src/app/admin/traffic/page.tsx) · [Sources report](../../../src/app/admin/sources/page.tsx)

Release checks for the implementation lane should cover successful payment with the survey unavailable, early return before payment verification, unpaid orders with a forged `?paid=1`, retail versus partner eligibility, skip, optional engine selection, retry, reload and concurrent submission. In every case, payment and filing access follow the existing flow independently of survey interaction.
