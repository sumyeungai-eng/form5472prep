# 2026-12-22: Form 5472 line 1j follows the first filing year

## Ownership
| Checkout / branch | Files |
|---|---|
| `~/Developer/f5472-wt/line-1j`, `fix/line-1j-first-filing-year` | `src/lib/pdf/{generatePackage,preflight,validatePackage,fieldMaps}.ts`, `src/config/filingPackage.ts`, `src/lib/admin/filingActions.ts`, `src/components/wizard/FilingWizard.tsx`, `src/app/admin/filings/[id]/EditFieldsCard.tsx`, `messages/*/wizard.json` (one string each), the matching tests, `docs/filing-package-rules.md`, this file |

`../video-embed` belongs to another session and was not touched.

## What changed (generator 2.5.4)
The form asks: "Check here if this is the initial year for which the U.S. reporting corporation is filing a Form 5472." We checked 1j only in the formation year, so an LLC formed in 2022 that files for the first time for 2024 got a blank box.

| Answer to "Has a Form 5472 been filed for this LLC for any year earlier than the first tax year in this order?" | Line 1j |
|---|---|
| No | Earliest tax year in the package |
| Yes | Not checked |
| Not sure | Not checked (as before) |
| Not answered | Formation year if it is in the package (as before), otherwise not checked |

- `line1jYear()` in `generatePackage.ts` is the only copy of the rule. A15 checks the package record against it. A43 (`validatePackage.ts`) checks the printed box in the PDF against it.
- W15 / W15b now appear once per package, say what our generated draft has on 1j, and ask the reviewer to check the LLC's other orders. Pre-flight never reads a staff-uploaded PDF, so the text asks staff to look at 1j there themselves.
- The wizard question and the admin field label now say "earlier than the first tax year in this order" (wording only, all six message files).
- Release hold `line_1j_outdated` in `canReleaseToClient`: a GENERATED package built before 2.5.4, not released and not signed, whose 1j is on the wrong year, cannot be released: "Regenerate the package: line 1j". Staff clear it with "Regenerate" or "Re-run pre-flight" on the order page. Nothing existing covered this: the sweep route only reports on a fresh in-memory package, no check compared versions, and pre-flight re-runs by itself only after a data edit.
- W15 used to go quiet when 1j was checked. That is removed: 1j can now be checked from the client's "no" alone.

## History
`20e69754` (July 2026) replaced a rule that checked the earliest selected year without asking about earlier filings; the question did not exist yet. `8d3c39cf` added the question but kept the formation-year limit. The July bug stays fixed: a later year is checked only on an explicit "No".

## Verification
- `line1j.test.ts` reads line 1j and Form 1120 item E back from generated PDFs: 10 cases. Four of them fail on the old code. Two more tests pair a correct record with a PDF whose 1j box is wrong and expect A43.
- Suites run: line1j, preflight, validatePackage, generatePackage, form5472Revision, pdfRegression, filingActions, WizardText. `tsc` and the production build also ran. The full suite was not run.
- The render check needs PyMuPDF, which this Mac's `python3` lacks. One generated page (formed 2022, "no", 2024) was checked by eye instead.
- Not merged, pushed or deployed.

## Contracts
- Form 1120 item E "Initial return" and the RCS sentence "This is the LLC's first tax year." follow the formation year, not line 1j.
- Do not suppress W15 because line 1j is checked.
- The `line_1j_outdated` hold must stay staff-side. It never applies to reviewed uploads or to released, signed or faxed packages.
- `priorForm5472Filed` is never copied to a new order or linked return. Keep it that way.

## Open
Owner decisions: none.

Follow-ups:
- No automatic check across a client's orders. W15 / W15b ask staff to look at the LLC's other orders and correct the answer by hand.
- Answers given under the old question wording ("for any earlier year") were not re-asked.
- Packages already released, signed or filed with the old line 1j were not reviewed.
- The new German, French, Spanish and Chinese strings need a native check before translation is switched back on (`I18N_ENABLED` is off).

## Lane notes
Built by a Claude (Opus) agent. Codex reviewed the first version (verdict FIX); its four points are in this branch.

## Release (2026-12-22)
- Owner approved the fix. Codex reviewed twice: FIX (four findings, all applied), then SHIP.
- After the rebase on 630de00b: 483 targeted tests passed (5 files), `tsc` exit 0, build exit 0. Pushed to `main`.
- `tsc` fails with TS6053 if it runs while `next build` is rewriting `.next/types`; run it before or after the build.
