# IRS Form 5472 Rev. December 2026 vs generator template — 2026-12-13

Read-only investigation (Codex gpt-6.3-astra). **Owner-gated: do not swap public/forms/f5472.pdf.**

## Verdict — Do not swap the template

**NEW is incompatible with the current generator.** I tested both PDFs using the existing 2025 F1 fixture, substituting NEW in memory. Generation completed, but recorded writes fell from 45 to 39, and preflight failures increased from **0 to 11**.

### 1. Revisions

| | OURS | NEW |
|---|---|---|
| Printed revision and PDF title | December 2023 | December 2026 |
| Metadata modified | 2024-01-03 | 2026-12-11 |
| Pages | 3 | 3 |
| AcroForm fields | 143 | 146 |

### 2. Field diff

Field names abbreviated below. `f` denotes text, `c` denotes checkbox. Checkbox pairs use `[0]` Yes and `[1]` No.

| Page / line | OURS → NEW |
|---|---|
| 1 — 52 → 56 fields | Address splits into street, suite, city, state, country and ZIP (`Line1a.f1_6–11`). Name and street resized. |
| 1 — remaining text | `f1_8–47` → `f1_12–51` (+4 by meaning). Six old full paths disappear, ten new paths appear. Checkboxes unchanged. |
| 2 — 48 → 48 | Identical names/types. 37 text rectangles adjusted by ≤1 pt. No semantic reassignment. |
| 3 — 43 → 42 | 18 → 15 text fields, 25 → 27 checkboxes. |
| 37 | `c3_1` unchanged |
| 38a | `c3_2` moves down 12 pt |
| 38b | Previously statement-only, adds Yes/No `c3_3` |
| 38c | `c3_3` → `c3_4`, down 55.8 pt |
| 39 / 40a / 41a | `c3_4/5/6` → `c3_5/6/7`, approximately 54 pt lower. 41a FDII → FDDEI. |
| 42a / 42b / 43a | `c3_7/8/9` → `c3_8/9/10`, down 54 pt |
| Remaining page 3 | `f3_1–6` move down ~54 pt. Line 44’s four fields merge into multiline `f3_7`. `f3_11–18` → `f3_8–15`. `c3_10–12` → `c3_11–13`. Reserved `c2_12` → `c3_14`. |

### 3. Generator impact

- `generatePackage.ts:1051–1111` — six missing writes (1b–1f and 1l). City lands in suite, form count in assets, payment total in business activity, owner address in incorporation country. Subsequent shareholder fields are misplaced.
- `generatePackage.ts:1113–1140` — page 2 mappings remain compatible.
- `generatePackage.ts:1142–1150` — intended No answers for 37, 39, 40a, 41a, 42a, 42b actually mark **37, 38c, 39, 40a, 41a, 42a**. Thus 38c is incorrectly answered and 42b blank.
- `fieldMaps.ts:5–89`, `fillForm.ts:18–60`, `generatePackage.ts:2711–2716` — fixed mappings, missing fields logged and skipped, one template for every year.

### 4. Tax year 2025 filed in 2026

**Unknown.** Neither the [new form](https://www.irs.gov/pub/irs-pdf/f5472.pdf) nor [December 2026 instructions](https://www.irs.gov/instructions/i5472) specifies a revision applicability cutoff. The instructions confirm the §1059A and FDDEI changes.

**Recommendation:** Retain OURS pending applicability confirmation. Implement versioned templates, mappings, address formatting and regression tests before adopting NEW.

**Confidence:** High on PDF differences and tested generator impact. Revision applicability remains unresolved. No repository changes.