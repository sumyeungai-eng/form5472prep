# 2026-12-13 — IRS Form 5472 Rev. Dec 2026 generator + intake copy (Claude session, "sur do all")

## Ownership / branches (NOT on main yet)
| Branch (origin) | Base | Owns | Status |
|---|---|---|---|
| `x-irsform` | `fix/w4-intake` a7e013f (other session's Wave 4 intake, unpushed there) + origin/main | `src/lib/pdf/**` (fieldMaps, generatePackage, preflight, validatePackage, fillForm), `public/forms/f5472-rev-2026-12.pdf`, `src/lib/pdf/__fixtures__/ty2025-f1-baseline.json`, `form5472Revision.test.ts` | Opus SHIP + Astra SHIP (3 rounds) |
| `x-intakecopy` | same base | `src/components/wizard/**` copy, `messages/*/wizard.json`, `src/lib/pricing.ts` label, `src/i18n/marketing/en.json` tier feature 5, marketing snapshots | Opus SHIP-after-fix + Astra SHIP-after-fix (fix applied: ac11309) |

**Ship rule:** both branches contain a7e013f. Do NOT push them to main until the Wave 4 intake lane (`fix/w4-intake`) lands on main — then merge/rebase these onto main, re-run `npx vitest run src/lib/pdf src/components/wizard src/i18n "src/app/(marketing)"` + tsc + build, push.

## What these change
- Generator: tax year ≤2025 → `f5472.pdf` (Rev Dec 2023), output byte-identical (baseline test + 10 fixture PDFs byte-compared by Astra). Tax year ≥2026 → `f5472-rev-2026-12.pdf` with a by-meaning map: line 1a split (street f1_6 / suite f1_7 blank, never guess-split / city / state / country in full / postal), page-1 +4 shift, Part VII 38b new box, 37 No → 38a–c blank, 43a/b never for a DE. Revision-aware preflight + validator; A39 now also checks horizontal overflow on Rev 2026 pages only. Fitted explicit font sizes on Rev 2026 (template default is 9pt).
- Intake copy: one package for all selected years (5472 + pro forma 1120 each), statement per missed year without an IRS penalty notice, relief is the IRS's decision, DIIRSP conditions + official name, preventative-only scope, review step = accountant review → client check & sign → one IRS fax. Penalty-protection claim removed. Disabled locales (de/es/fr/zh) carry the English text for changed keys. Unused "Prepared and filed in 5-7 business days" key deleted.

## Contracts
- `setText(..., { overrideWidgetFontSize })` is opt-in; only the Rev 2026 path passes it. Legacy output must stay identical — the baseline test enforces it.
- Country on Rev 2026 line 1a goes through `llcCountryForForm5472Rev2026` (Intl.DisplayNames + overrides); shared `normalizeCountry` untouched.
- Wizard `w()` looks up catalog keys by exact English text: change component English and all 6 catalogs together.

## Open
- OWNER/deploy check: any TY2026 package already generated (short-year exception) on the old form will switch to Rev 2026 on regeneration — check DB for released/signed TY2026 packages before deploying.
- TY2026 full-year packages need the 2026 Form 1120 template + map once the IRS publishes it (only `f1120--2025.pdf` exists).
- Pre-existing: A10 flags Jan-1 formation-year packages (Initial Return box vs `isInitialYear=false`, generatePackage ~2663).
- Cited-page follow-ups needing owner OK: /form-5472-instructions step 6 (unconditional Part V statement), /pro-forma-1120 "CP-575 gives a US address".
- Shipped today separately: /form-5472-instructions correction (main 32f668b, live).

## Shipped 2026-12-14
- After "1st 5472" landed W2 outbox + W4 on main (cfd84c8), x-irsform (630374e) and x-intakecopy (ba24dfb) were merged in worktree `~/Developer/f5472-wt/x-ship`. generatePackage.ts merged without conflict (canUsePriorRevision + missingPackageRequiredFields tax-year entry from main kept); only home/pricing snapshots conflicted, regenerated, diff = the RCS pricing label only.
- Verified: full vitest 6290 passed / 1 skipped; tsc clean; build green (own `npm ci` + `prisma generate` — the shared node_modules in moz-1104-fix has a pre-outbox Prisma client; do not symlink it for outbox-era branches).
- Still owner-gated: TY2026 regeneration DB check (SQL in this log's open items); TY2026 Form 1120 template once IRS publishes the final form.
