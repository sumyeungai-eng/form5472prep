# 2026-12-22: Form SS-4 moved to Rev. December 2026

## Ownership
Worktree `~/Developer/f5472-wt/ss4`, branch `feat-ss4` (from `origin/main` bf345a0). Files: `public/forms/fss4.pdf`,
`src/lib/pdf/ss4*.ts`, `src/components/admin/Ss4Panel.tsx`, `src/app/(marketing)/ein/page.tsx`, the EIN section of
`src/lib/llms.ts`, `docs/reviews/ss4-field-map.md`. Not pushed or deployed at the time of writing.

## What changed
- New official template and full field remap. The IRS reused old field names for different boxes.
- Responsible party is now 7c (name) and 7d (tax ID). Lines 7a and 7b (minors) are never filled.
- Cell widths updated: line 6 243.8, 7c 243.1, 7d 279.8. Other cells kept their size.
- New staff warnings: 7d blank (quotes the IRS rule) and 9b blank (9b now applies to all entity types).
- `ss4.test.ts` ties every mapped field to its printed label. It fails against the December 2025 template.

## Contracts (update the 2026-09-20 log)
- Saved `ss4Options` keys are unchanged: `responsibleParty` prints on 7c, `responsiblePartyTin` on 7d.
- Line 7d is never prefilled with "Foreign". The rule needs "doesn't have and is ineligible to obtain an SSN or
  ITIN", and the EIN form only asks whether the customer has one.
- Signing is unchanged. Staff place the signature by clicking on the page, so there are no fixed coordinates, and
  the signature row did not move.

## Open: owner decisions
1. The instructions say a stamped or electronic signature is not accepted and a handwritten one is required.
2. Line 9b: prefill the state from the LLC's formation state? Today it is blank with a warning.
3. Lines 9a and 10: the IRS gives exact wording for Form 5472 filers ("Foreign-owned U.S. disregarded entity-Form
   5472"; line 10 Other, "Foreign-owned U.S. disregarded entity filing Form 5472"). The 9a wording is about 201 pt
   at 9 pt and the cell is 180 pt, so it needs a smaller font. The line 10 text is over our 40-character limit.
4. Line 15: the IRS says "N/A" when no employees are planned. We leave it blank.
5. The instructions limit phone applications to entities formed outside the US; our pages still offer phone.
6. Forms already generated on the December 2025 revision stay as they are until staff press Generate again, which
   discards any customer signature.

## Follow-up
The fit warning assumes average-width letters, so a long ALL-CAPS name can clip without a warning (existing limit).
