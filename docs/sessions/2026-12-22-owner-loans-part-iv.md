# Owner loans in Form 5472 Part IV (generator 2.6.0), 2026-12-22

Branch `feat-loans`, worktree `~/Developer/f5472-wt/loans`, from `origin/main` bf345a0.
Two local commits only: not pushed, not deployed. No migration.

## Ownership
| Area | Files |
|---|---|
| Generator and checks | `src/lib/pdf/{loanBalances,generatePackage,fieldMaps,preflight,validatePackage}.ts`, `src/config/filingPackage.ts` |
| Row model, admin | `src/lib/partV.ts`, `src/lib/schemas.ts`, `src/lib/admin/filingActions.ts`, admin `EditFieldsCard.tsx`, `YearBreakdown.tsx` |
| Wizard | `transactionsAnswers.ts`, `TransactionsReview.tsx`, `messages/*/wizard.json` |

## What shipped
- Lines 17a/17b and 31a/31b filled (both template revisions), 22 = 17b, 36 = 31b, 1f = 1h = 22 + 36 + Part V + Part VI.
- Loans left the Part V rows and total. The statement lists them under "Part IV Loan Detail (not included in the Part V total)".
- Four new row categories in the existing `reportableTransactions` JSON: `loan_{from,to}_owner_{opening,repaid}`.
- Wizard: two optional fields per loan direction (still owed at the start, repaid). Admin: the same as line items.
- A55 (staff must confirm a figure), A56 (Part IV read back from the PDF), W49 (Part V row that reads like a loan). A41 recomputes 1f from the printed parts.

Evidence: `src/lib/pdf/loansPartIV.test.ts`; a two-year sample (Rev. 12-2023 and Rev. 12-2026) rendered and read by eye.

## Second commit: fixes from the independent tax review
- A57 blocks release when the same money may sit in Part V and in a loan, or in a typed total and in itemised rows. The wizard says so too (no block).
- An earlier year fixes the next opening balance only if it is the year immediately before and is the formation year or has confirmed figures. The wizard asks for the opening balance in every other case (`loanOpeningKnown` runs the generator's own rule).
- Lines 42a and 42b follow a staff choice (`loanSafeHaven`), A58 until chosen.
- A converted opening balance shows its exchange rate and triggers W45.
- Customer review page shows readable row types in six languages. Bulk paste reads "Owner repaid loan" correctly; an unclear repayment stays in the paste box, which is saved and shown to staff.

## Contracts
- `loanSafeHaven` lives in `zeroConfirmations` but is staff-only: the customer route drops what the browser sends and keeps the stored value. The customer schema stays strict.
- With no loan in the year, lines 42a and 42b are `No` whatever is stored.
- A blank opening balance or repayment is never 0. It is derived (formation year, confirmed year immediately before), entered, or A55.
- "No money moved" with no rows confirms "nothing repaid". Nothing else does.
- `PART_V_CATEGORIES` is every row the generator reads; `isLoanCategory` splits Part IV from Part V.
- A55 texts name the labels in `LINE_ITEM_CATEGORIES`. Change both together.
- Stored packages do not change. A new one is made only by Regenerate, Re-run pre-flight or a field save on an unreleased order.

## Open: owner decisions
- Right after deploy: a package generated before 2.6.0 whose stored pre-flight passed can still be released with the
  old numbers. `GET /api/admin/preflight-sweep` (read-only) rebuilds unsigned orders and lists those with A55; re-run
  pre-flight on each. No automatic release block was added.
- Orders signed but not faxed, and orders already faxed, that contain loans still carry the old numbers. Decide whether to re-sign or amend them.
- Interest on loans (lines 18 and 32) is not captured.

## Open: follow-ups
- A57 matches exact amounts only. A transfer less a bank fee is not matched.
- `src/lib/faq.ts` (what counts as a reportable transaction) says most owner-to-LLC payments go in Part V: loans go in Part IV.
- A customer who answers "No money moved" while an older loan is unpaid cannot be detected.
- A loan mentioned only in the free-text "other transactions" note is not flagged.
- The wizard fields were tested in code, not clicked through in a browser.

## Lane notes
Claude Opus built it. An independent tax review found the points fixed in the second commit; that commit itself still needs a read-only review before merging.

## Third pass (orchestrator)
- W50 (staff warning): a typed loan total beside same-direction Part V rows. Covers instalments, which A57's exact match cannot see.
- Customer step clicked through in a browser on a throwaway page with made-up data: 2025 asks for the opening balance when 2024 loans were not answered; incomplete loan answers still save and continue.
- Public copy: the FAQ (en, de, zh-Hans) now says loans go in Part IV; the services hub says a dissolved LLC files a final return when its last year has reportable transactions.
- Reviewer: Opus, because Codex had no credits. The staff admin screen was not clicked through.

## Release (2026-12-22)
- Rebased on 557b78a8 (line 1j, generator 2.5.4) as branch `loans-merge` in `~/Developer/f5472-wt/ss4`. Six import/comment/loop conflicts, both sides kept. The `line_1j_outdated` hold compares versions numerically, so 2.6.0 packages pass it.
- On the combined code: 1,599 related tests, `tsc` and the production build pass. The full suite was not run. Reviewer verdict: SHIP (given before the rebase; the rebase itself was covered by the tests only).
- Open, staff: orders with a loan whose package was generated before 2.6.0 keep the old figures. Regenerate them before release (`GET /api/admin/preflight-sweep` lists them under A55, A57 or A58).
- Open, owner: whether to amend loan filings already signed or faxed.
