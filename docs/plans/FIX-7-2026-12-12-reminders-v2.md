# Reminders v2 — fix round 7 (2026-12-13)

On top of the current uncommitted work (PLAN, FIX-1..6). Implement exactly these; nothing else.

1. **Direct filings count only for years the LLC existed** (`src/lib/reminders.ts`). A paid direct
   `Filing` qualifies a user for reminders about `taxYear` only when `min(filing.taxYears) <= taxYear`
   (same idea as the EIN cutoff and the extension `taxYear <= taxYear` rule). A filing whose earliest
   tax year is later than `taxYear` neither qualifies the user nor contributes its LLC name. The
   "already filed for taxYear" exclusion is unchanged (it still uses every paid filing).
2. **Case-insensitive de-duplication of LLC names** in `previousLlcNames`: de-duplicate on the
   trimmed, lowercased name, keeping the first original spelling.
3. **Tighter US-citizenship match** (`isUsCitizenship`): do not match "non-US", "non-U.S.",
   "Latin American", "South American", "Central American". Keep every case the existing tests treat
   as US. Treat `american` as US only when it is the whole value or "american citizen".
4. **An unnamed qualifying extension counts as an open entity** in the closed-LLC rule, exactly like
   an unnamed open filing (`hasUnnamedOpenFiling`).
5. **Chinese copy for first-time recipients** (`messages/zh-Hans/email.json`, `messages/zh-Hant/email.json`):
   the January text variant and both March formats must not refer to a form the recipient
   "submitted" or "filed" with us. Use neutral wording about the LLC's filing deadline, faithful to
   the English. Do not change other locales.

Tests: filing with taxYears [2027] does not qualify for taxYear 2026 (and its name is absent);
filing with [2025, 2026]... qualifies for 2026; names "Acme LLC" + "ACME LLC" appear once;
"non-US", "Latin American" → not US; "American", "american citizen", "US" → US; closed named filing +
unnamed extension (taxYear ≤ target) → user NOT excluded.

Owned files: `src/lib/reminders.ts`, `src/lib/reminders.test.ts`, `messages/zh-Hans/email.json`,
`messages/zh-Hant/email.json`.

Verification (paste verbatim):
```
npx vitest run src/lib/reminders.test.ts src/app/api/cron/routes.test.ts src/lib/emailI18n.test.ts src/lib/partner/clientMail.test.ts src/lib/legalPages.test.ts src/i18n
npx tsc --noEmit
```
Do not commit. Report: files changed, decisions, verification output verbatim.
