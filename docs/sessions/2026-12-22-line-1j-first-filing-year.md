# 2026-12-22: Form 5472 line 1j follows the first filing year

## Ownership
| Checkout / branch | Files |
|---|---|
| `~/Developer/f5472-wt/line-1j`, `fix/line-1j-first-filing-year` | `src/lib/pdf/{generatePackage,preflight,fieldMaps}.ts`, `src/config/filingPackage.ts`, `src/lib/pdf/{line1j,preflight,validatePackage}.test.ts`, `docs/filing-package-rules.md`, this file |

`../video-embed` belongs to another session and was not touched.

## What changed (generator 2.5.4)
The form asks: "Check here if this is the initial year for which the U.S. reporting corporation is filing a Form 5472." We checked 1j only in the formation year, so an LLC formed in 2022 that files for the first time for 2024 got a blank box.

| Answer to "Has a Form 5472 been filed for this LLC for any earlier year?" | Line 1j |
|---|---|
| No | Earliest tax year in the package |
| Yes | Not checked |
| Not sure | Not checked (as before) |
| Not answered | Formation year if it is in the package (as before), otherwise not checked |

- `line1jYear()` in `generatePackage.ts` is the only copy of the rule. Pre-flight A15 imports it.
- W15 / W15b now appear once per package, say whether 1j is checked and for which year, and ask the reviewer to check the LLC's other orders.
- W15 used to go quiet when 1j was checked. That is removed: 1j can now be checked from the client's "no" alone.

## History
`20e69754` (July 2026) replaced a rule that checked the earliest selected year without asking about earlier filings; the question did not exist yet. `8d3c39cf` added the question but kept the formation-year limit. The July bug stays fixed: a later year is checked only on an explicit "No".

## Verification
- `line1j.test.ts` reads line 1j and Form 1120 item E back from generated PDFs: 10 cases. Four of them fail on the old code.
- Suites run: line1j, preflight, validatePackage, generatePackage, form5472Revision. `tsc` and the production build also ran. The full suite was not run.
- The render check needs PyMuPDF, which this Mac's `python3` lacks. One generated page (formed 2022, "no", 2024) was checked by eye instead.
- Not merged, pushed or deployed.

## Contracts
- Form 1120 item E "Initial return" and the RCS sentence "This is the LLC's first tax year." follow the formation year, not line 1j.
- Do not suppress W15 because line 1j is checked.
- `priorForm5472Filed` is never copied to a new order or linked return. Keep it that way.

## Open
Owner decisions:
- The question does not say "earlier than the years you are ordering". A client who filed 2024 and now orders 2022 may answer "Yes", which leaves 2022 blank with no warning. Clearer wording would fix it.
- Staff should correct the answer by hand when an earlier order of ours covers an earlier year. W15 asks for this; nothing looks it up.

Follow-ups:
- Unreleased packages made by 2.5.3 keep the old line 1j until they are regenerated or pre-flight is re-run.
- Packages already filed with 1j blank were not reviewed.

## Lane notes
Built by a Claude (Opus) agent. An independent Codex review is still due before merge.
