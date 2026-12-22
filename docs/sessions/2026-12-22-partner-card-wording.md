# 2026-12-22 — Partner dashboard card wording

## Ownership
| Checkout / branch | Files |
|---|---|
| `~/Developer/f5472-wt/auth-next-redirect`, branch `fix/partner-card-wording`, pushed to `main` | `src/app/partner/PartnerBrandCard.tsx`, `src/app/partner/PartnerBrandCard.test.tsx` (new), `docs/COWORK-UPDATES.md`, this log |

## What shipped
- The card on `/partner` said "We never contact your clients or show them our name or prices." That is untrue while the neutral portal domain is off: clients open their links on form5472prep.com, under our header and logo.
- The line now depends on `portalActive`. Off: it says the intake and signing pages still carry the Form5472 Prep name and logo. On: clients never see our name.
- Production check on 2026-12-22: `NEXT_PUBLIC_PARTNER_PORTAL_HOST` is not set (the live JS bundle still holds the un-inlined env lookup).
- "Never contact/email your clients" is now limited to "about these filings" (Codex finding): we do email someone who buys an EIN, ITIN or 7004 from us directly.
- No other page made the claim. `/services/white-label-form-5472-filing` already says client pages open on form5472prep.com.

## Evidence
- `PartnerBrandCard.test.tsx` covers both states; `page.test.tsx` still passes (3/3 together).
- `tsc --noEmit` clean and `next build` exit 0 before the push. Read-only Codex review: HOLD on the over-broad "never contact", fixed and re-reviewed.

## Contracts
- Card text must match what the code does. Setting the portal host and redeploying switches the line by itself.

## Open
- Owner-gated: the neutral domain (register it, add it to Vercel, set the env var, redeploy).

## Lane notes
- After pulling, run `npx prisma generate`; a stale client shows false `prepaid*` type errors.
