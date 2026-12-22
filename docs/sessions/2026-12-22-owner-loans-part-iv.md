# Owner loans in Form 5472 Part IV (generator 2.6.0), 2026-12-22

Branch `feat-loans`, worktree `~/Developer/f5472-wt/loans`, from `origin/main` bf345a0.
Local commit only: not pushed, not deployed. No migration.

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

## Contracts
- A blank opening balance or repayment is never 0. It is derived (formation year, previous packaged year), entered, or A55.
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
- A customer who answers "No money moved" while an older loan is unpaid cannot be detected.
- A loan mentioned only in the free-text "other transactions" note is not flagged.
- The wizard fields were tested in code, not clicked through in a browser.

## Lane notes
Claude Opus built it. No independent review yet: run the read-only Codex review (tax logic) before merging.
