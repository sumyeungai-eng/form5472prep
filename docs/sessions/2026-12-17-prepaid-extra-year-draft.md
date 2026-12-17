# 2026-12-17 — $99 extra-year payment → pre-filled prepaid draft

## Ownership
| Checkout / branch | Owns |
|---|---|
| `~/Developer/f5472-wt/prepaid-draft` (fresh GitHub clone), branch `feat/prepaid-draft` → merged to `main` | everything in this change (list below) |
| `~/Developer/form5472` | clean read-only clone for Claude Cowork (iCloud-free). `git pull` before use. |
| `~/Documents/Claude work/form5472` | another session's checkout — its git object store is CORRUPT (iCloud evicted pack files). Do not use; not repaired (owner not yet asked). |

Specs, fix rounds and all reviews: `~/Developer/f5472-wt/specs/prepaid-draft-*.md` (local, not pushed — they describe exploit paths).

## What shipped
Owner request (2026-12-17): a returning customer pays $99 on `/pay/additional-year` for an extra tax year (e.g. a final 2026 return after closing the LLC) without re-entering everything. Owner decisions: match by **account email + LLC name**; the page asks **purpose + tax year**; the encrypted **SSN is copied** like the admin "Add another return" button.

Flow:
1. `/pay/additional-year` asks "An extra tax year" (+ year) or "An amended return"; Stripe metadata gets `purpose`, `taxYear`. Thanks page never reveals a match.
2. Webhook → `recordExtraCheckoutPayment` enqueues `extra_payment.prefill_draft` (extra-year only).
3. Handler `src/lib/extraPayment/prefillDraft.ts`: exactly one paid, non-partner LLC of the user whose normalized name matches → DRAFT with copied identity (`copyReturnIdentity`, shared with linkedReturn), `prepaid*` columns, tier standard; customer email "Your {year} Form 5472 return is ready to finish". Otherwise IDs-only staff alert `extra_payment_unmatched` with reason (`no_account`, `no_llc_match`, `multiple_llcs`, `partner_order`, `year_already_filed`, `amount_mismatch`, `no_email`).
4. Checkout: a prepaid draft never reaches Stripe — `recordPrepaidFilingPayment` claims DRAFT→PAID with the $99 payment ref and enqueues the normal FILING_TASKS; warn-only alerts `prepaid_year_mismatch`, `prepaid_tier_changed`, `prepaid_identity_changed`.
5. Admin: "Prepaid ($99 page)" field, search by payment ref, **Revoke prepaid** (refund / was an amendment), **Clear copied SSN** (DRAFT only), **Confirm SSN still correct** (non-DRAFT; separate `ownerSsnConfirmedAt/By` columns), Resend magic link.

Migration `20261217120000_filing_prepaid_payment`: additive nullable columns + unique index on `prepaidPaymentRef`.

Review: 9 rounds, Codex read-only + fresh Opus deep-reasoner on the same brief each round, never cross-shown. Opus SHIP from round 3 (and rounds 8–9); Codex FIX FIRST through round 9 on progressively narrower edge cases. Owner chose "Fix these 2, then ship" after round 9 (Unicode SSN-in-reason filter; SSN-received notification throttle). Fix round 9 verified by tsc + targeted vitest + build before push.

Evidence: see the commit range and the deploy check recorded at the bottom of this file.

## Contracts a future editor must respect
- **Prepaid drafts are never charged and never reach Stripe.** Any new checkout/payment path must check `prepaidPaymentRef`.
- **Never delete, reuse, supersede, auto-remind or rebind a prepaid draft.** Guards: customer DELETE, admin deleteDraft, `cleanup_orphan_drafts.ts`, `findOrCreateDraft`, `/api/filings` POST, `supersedeDrafts`, abandoned-draft cron + admin counter + recovery views, reminders, bind-email/save-for-later/PATCH, Google sign-in `start`.
- **Inherited SSN** = `prepaidSourceFilingId` set, SSN present, not confirmed, submitted no later than `prepaidAt`. It is cleared ONLY on a DRAFT with no package artefact. Outside DRAFT, staff must enter the new owner's SSN or "Confirm SSN still correct" before changing the owner. Never clear SSN columns once a package can exist (downstream iOS/fax/email SSN guards read them).
- Admin regenerate/upload/pre-flight paths are deliberately identical to pre-change `main` (round 6 removed experimental fences).
- Reasons on clear/confirm/revoke reject SSN-shaped text. Alerts are IDs-only.
- Never block customers: extra years / changed EIN / tier only raise staff alerts.

## Open
Owner-gated decisions:
- Treat `prepaid_year_mismatch` / `prepaid_identity_changed` / `prepaid_tier_changed` alerts as "hold before fax"? (recommended; add to staff notes)
- Automatic follow-up reminder for unfinished prepaid drafts (currently none — staff check manually).
- Revenue: the $99 counts as filing revenue only when the customer submits.

Follow-ups (not done):
- Stripe idempotency for double-submitting the $99 page.
- Refund/dispute webhooks (staff use Revoke prepaid today).
- Pre-existing race (Codex, every round): concurrent admin regeneration can publish stale bytes / clear a newer release — same on pre-change `main`. Fix with conditional publication separately.
- iOS v1 list shows amountPaid 0 for unsubmitted prepaid drafts (cosmetic).
- First live run: verify one real $99 → draft → submit end to end.

## Lane notes
- The local `~/Documents` git store is corrupt; all git work for this used a fresh `git clone` in `~/Developer/f5472-wt/`. `node_modules` there is a directory of symlinks into `../ship-w2w4/node_modules` with a local `.prisma` client.
- Codex Sol implemented every round (`codex exec -m gpt-6.2-sol -s workspace-write`); reviews used `codex exec -c model_reasoning_effort=high -s read-only` and a fresh Opus agent.
- Concurrent session pushed `5b5af26` (auth `?next=` hardening) during this work — disjoint files, merged cleanly.

## Evidence (2026-12-17)
- Commits: `a088d8b` (feature) + merge `d04316a` onto `5b5af26`; pushed to `main`.
- Local gate on the merged tree: prisma validate OK, tsc 0, next lint 0, targeted vitest 97 files / 1834 tests pass, `next build` 0.
- Vercel production deploy `dpl_G6MVPHw6Pog1W4jEjp5bCBzirgq9` READY (vercel-build runs `prisma migrate deploy`, so the additive migration applied with it).
- Live smoke: `/`, `/start`, `/pay/additional-year`, `/pay/additional-year/thanks` all 200; the page shows the "extra tax year" / "amended return" choice; `POST /api/pay/additional-year` returns 400 for an empty body and for tax year 1990.
- Not verified live: a real $99 payment → draft → submit (no real payments by agents). First real customer run should be watched by staff.
