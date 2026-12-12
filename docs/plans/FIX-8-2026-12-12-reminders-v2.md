# Reminders v2 — fix round 8 (2026-12-13)

On top of the current uncommitted work (PLAN, FIX-1..7). Implement exactly these; nothing else.

1. **Validate `taxYear` on the admin run route** (`src/app/api/admin/reminders/run/route.ts`). If a
   `taxYear` is supplied it must be an integer between 2000 and 2100 inclusive
   (`Number.isInteger`), else return HTTP 400 `{ error: "invalid taxYear" }` before calling
   `runCampaign`. Also guard inside `runCampaign` (`src/lib/reminders.ts`): a non-integer or
   out-of-range `taxYear` returns `attempted: 0` with one error `{ userId: "-", message: "invalid taxYear" }`
   and runs no query. Tests for both (e.g. `1e309`, `2026.5`, `1999`, `"2026"` string).
2. **No stale April runs.** A NON-dry-run `april` campaign more than 183 days after the rolled
   original due day (IRS day, same rule as the existing guard) sends nothing and returns
   `attempted: 0` with one error `{ userId: "-", message: "april reminder too long after the deadline" }`.
   Dry runs unaffected. Tests either side of the boundary.
3. **Blank-name qualifying EIN counts as an open entity** in the closed-LLC rule, exactly like
   `hasUnnamedOpenFiling` and unnamed extensions. Test.
4. **Privacy copy** (`src/app/(marketing)/privacy/page.tsx`, reminders paragraph): add that a prior
   paid filing counts only when it covers the reminder year or an earlier year.

Owned files: `src/app/api/admin/reminders/run/route.ts` (+ its test file if one exists; otherwise
add `route.test.ts` beside it following the repo's route-test style), `src/lib/reminders.ts`,
`src/lib/reminders.test.ts`, `src/app/(marketing)/privacy/page.tsx`.

Verification (paste verbatim):
```
npx vitest run src/lib/reminders.test.ts src/app/api/cron/routes.test.ts src/app/api/admin/reminders src/lib/emailI18n.test.ts src/lib/partner/clientMail.test.ts src/lib/legalPages.test.ts src/i18n
npx tsc --noEmit
```
Do not commit. Report: files changed, decisions, verification output verbatim.
