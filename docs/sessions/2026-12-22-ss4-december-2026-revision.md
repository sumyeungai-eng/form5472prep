# 2026-12-22: Form SS-4 moved to Rev. December 2026

## Ownership
Worktree `~/Developer/f5472-wt/ss4`, branch `feat-ss4` (from `origin/main` bf345a0). Files: `public/forms/fss4.pdf`,
`src/lib/pdf/ss4*.ts`, `src/components/admin/Ss4Panel.tsx`, `src/app/(marketing)/ein/**`, `src/lib/einApplicationFaq.ts`,
the EIN lines of `src/lib/llms.ts`, `docs/reviews/ss4-field-map.md`. Not pushed or deployed at the time of writing.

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
2. Forms already generated on the December 2025 revision stay as they are until staff press Generate again, which
   discards any customer signature.

## Second commit: entries the December 2026 instructions ask for
- 9a default is the exact IRS text for Form 5472 filers, printed in a smaller font (that field only, 7 pt floor).
  The old default is upgraded when saved options load; other saved text is untouched.
- 9b is prefilled from a recognised `llcState` only, never from an address. Options saved earlier with a blank 9b
  stay blank and show the warning.
- 15 prints "N/A" at generation when all line 13 counts are 0 and no date is entered.
- Line 10 text limit is 90 characters. "Started new business" is still the default.
- Fit warnings use Helvetica glyph widths, so ALL-CAPS names are covered.
- EIN pages, EIN FAQ and `llms.ts` no longer offer phone applications for US LLCs. Still to fix:
  `src/components/blog/BlogOrderCta.tsx:33`, `src/lib/faq.ts` and `src/i18n/marketing/*`.

## Third pass: independent review (Opus; Codex had no credits)
- Line 10 now defaults to Other, "Foreign-owned U.S. disregarded entity filing Form 5472", for one-member LLCs. Saved applications keep the reason staff chose.
- Staff are warned when the applicant fax is blank (the IRS faxes the EIN back). Line 15 stays blank for withholding agents, who must enter a date.
- All "we call the IRS" / "fax or phone" claims are gone: EIN pages, FAQ, llms, blog call-to-action, landing page, marketing catalogs and the paid-order email in six languages. The IRS takes phone applications only from entities formed outside the US.
- "Foreign" on line 7d is now described with its condition: no SSN or ITIN, and not eligible for one.
- Left alone on the owner's instruction: how signatures are collected.
- Open: our "1-5 business days" promise sits close to the IRS's "generally within 4 business days" by fax.
