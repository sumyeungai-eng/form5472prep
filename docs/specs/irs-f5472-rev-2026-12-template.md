# Spec — support IRS Form 5472 Rev. December 2026 in the generator

Status on 2026-12-13. Implemented locally on the merged Wave 4 intake base (`a7e013f`). Round 2 clarified that line 37 No leaves 38a, 38b and 38c blank. The revision uses the intake address components and keeps inline suite text in the street field. Opus and Astra review is pending.

Release dependencies. Include the supplied `public/forms/f5472-rev-2026-12.pdf` in the integration commit. Full-year TY2026 packages still require a TY2026 Form 1120 template and field map. TY2026 generation tests use the existing Form 1120 short-year exception.

## Rule
- Tax years <= 2025: keep `public/forms/f5472.pdf` (Rev. December 2023) exactly as today. Zero change to any current order's output.
- Tax years >= 2026: new template `public/forms/f5472-rev-2026-12.pdf` (download from irs.gov/pub/irs-pdf/f5472.pdf, last-modified 2026-12-11).
- Rationale: TY2026 returns are the first that can only be filed after the new revision's release; earlier years keep the form every past package used. Revisit if IRS publishes an applicability statement.

## Field differences (from docs/reviews/irs-f5472-rev-2026-12-generator-impact.md)
- Page 1: Line 1a address split into street/suite/city/state/country/ZIP (`Line1a.f1_6–11`); `f1_8–47` → `f1_12–51`.
- Page 2: unchanged.
- Page 3: 38b gains a Yes/No pair (`c3_3`); 38c `c3_3`→`c3_4`; 39/40a/41a `c3_4/5/6`→`c3_5/6/7`; 42a/42b/43a `c3_7/8/9`→`c3_8/9/10`; line 44 four fields → one multiline `f3_7`; `f3_11–18`→`f3_8–15`; `c3_10–12`→`c3_11–13`.

## Work
1. Per-revision field maps (fieldMaps.ts) + template picker by tax year; generatePackage uses the picked map; preflight/validator (A39–A51) aware of both.
2. Part VII on Rev. 12/2026: answer 37, 38a, 38b, 38c, 39, 40a, 41a, 42a, 42b exactly as today's intent (all No for a standard DE), 38b No now has its own box.
3. Regression tests: TY2025 fixture output byte/field-identical to today; TY2026 fixture writes every intended field (0 missing writes, 0 preflight failures), checkbox-by-checkbox assertions for Part VII.
