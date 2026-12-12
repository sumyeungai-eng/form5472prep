# Reminders v2 — fix round 1 (2026-12-12)

Applies on top of the uncommitted work in this worktree (spec: `PLAN-2026-12-12-reminders-v2.md`).
Two independent reviews returned FIX. Implement exactly these changes; nothing else.

## Objective — eight fixes

1. **Only a delivered, on-time extension counts** (`src/lib/reminders.ts`, `src/lib/email.ts`).
   Today any paid `ExtensionApplication` counts, so a late or never-delivered Form 7004 makes the
   September email tell an already-late customer "you have an extension".
   A *valid extension for taxYear* = paid (`paidAt != null`, status not CANCELLED) AND
   `taxYear === taxYear` AND `faxDeliveredAt != null` AND
   `isExtensionValid(taxYear, null, { filed: "yes", transmittedAt: faxDeliveredAt })` from
   `src/lib/schemas.ts` is true (that function owns the timeliness rule — do not re-derive dates).
   Use this definition everywhere the code now checks "has extension": exclusion from
   january/march/april, and the september audience. Load `faxDeliveredAt` in the select.
   The September email's deadline must come from
   `effectiveDueDateUtc(taxYear, null, { filed: "yes", transmittedAt: <that faxDeliveredAt> })`
   — pass the delivery date through `ReminderArgs` (add an optional `extensionTransmittedAt?: Date`)
   instead of the hardcoded `transmittedAt: null`.
   Add a `shortcut:` comment: dissolved LLCs (short final year) are not considered for the deadline.

2. **September names only the extended LLCs.** For the `september` campaign `previousLlcNames`
   = distinct non-blank `llcName`s of that user's *valid* extensions for taxYear only.

3. **Partner mail guard** (`src/lib/partner/clientMail.ts`): add `"april_reminder"` and
   `"september_reminder"` to `DROP_KINDS` (use the exact `log.kind` strings the new senders in
   `email.ts` pass; check them). Unlisted kinds are *redirected to the partner* by default, so without
   this a partner would receive the client's reminder. Add a test in the existing clientMail test file
   if one exists (find it), asserting both kinds are dropped.

4. **Who counts as an audience member** (`src/lib/reminders.ts`):
   - Remove ITIN-only buyers: drop `itinApplications` from the eligibility OR (an ITIN alone does not
     mean the person owns a US LLC). Keep everything else about ITIN out of the reminder path;
     remove the now-unused select.
   - EIN buyers count only when `llcMembers` is `1` or `null` (`> 1` = a partnership, which files
     Form 1065, not Form 5472). Put this in the Prisma `where` so it is enforced in the query.

5. **Copy that only fits past filers** (`messages/*/email.json`, all six locales, and `email.ts`):
   - Add `hasPreviousFiling: boolean` to `ReminderArgs`; set it in `runCampaign` from whether the
     user has at least one paid direct `Filing`.
   - January `bodyHtml2` / its text variant and March `bodyHtml3` / its text variant: the sentence
     promising previous answers / LLC and owner details are kept or carried forward is shown ONLY when
     `hasPreviousFiling` is true. Implement with a separate message key for the sentence (e.g.
     `januaryReminder.prefill`, `marchReminder.prefill`) so the rest of the sentence stands alone.
     September's closing sentence ("We've kept your previous LLC and owner details on file…")
     follows the same rule.
   - January `bodyHtml3` (the "Why now?" box) must not promise there is no risk of penalties.
     English: `{tag0}Why now?{tag1} Filing early means no last-minute rush before the deadline.`
     Translate faithfully in the other five locales.

6. **Claim errors are not swallowed** (`runCampaign`): in the `reminderSent.create` catch, skip
   silently ONLY for Prisma unique-violation `P2002`; any other error goes into `result.errors`
   (and `result.failed`) and the user is not emailed. Add a `shortcut:` comment: a provider timeout
   after the email was accepted can still cause a duplicate on a later retry; fix with a provider
   idempotency key if it ever happens.

7. **April cannot go out before the deadline** (`runCampaign`): for a NON-dry-run `april` campaign,
   if `Date.now()` is before `filingDueDateUtc(taxYear) + one day` (shared rule; read how
   `filingDueDateUtc` is used elsewhere), send nothing and return a result with one error
   `{ userId: "-", message: "april reminder before the deadline" }` and `attempted: 0`.
   Dry runs still compute the audience.

8. **Account-level coverage stays** — add a `shortcut:` comment in `findEligibleUsers`: coverage
   is per account, so a customer who filed for one LLC is not reminded about a second; track per
   entity if multi-LLC customers become common.

## Tests (`src/lib/reminders.test.ts`, plus fixtures)

- Make the Prisma mock stop pre-filtering rows that the code under test is supposed to filter:
  either return raw rows and let the code's own filtering run, or assert the exact `where`/`select`
  passed to `prisma.user.findMany` covers unpaid, CANCELLED and null-`userId` applications.
- New cases: extension paid but `faxDeliveredAt` null → not extended (gets January/April, not
  September); extension delivered after the 7004 deadline → not extended; on-time delivered
  extension → excluded from january/march/april, included in september with only its LLC name and
  the extended deadline; EIN with `llcMembers: 2` excluded; ITIN-only user excluded;
  `hasPreviousFiling` true only with a paid direct filing; non-P2002 claim error lands in `errors`
  and sends nothing; live april before the deadline sends nothing; dry-run april still counts.
- Email hash fixtures: put the updated/new English hashes in
  `src/lib/__fixtures__/email-english-sha256.json` (the real fixture) and remove the inline
  overrides that were added to `src/lib/emailI18n.test.ts`.

## Files (owned)

Everything owned by the original spec, plus `src/lib/partner/clientMail.ts`, its existing test
file, and `src/lib/__fixtures__/email-english-sha256.json`. Touch nothing else. No schema change.

## Verification (run; paste output verbatim)

```
npx vitest run src/lib/reminders.test.ts src/app/api/cron/routes.test.ts src/lib/emailI18n.test.ts <clientMail test file>
npx tsc --noEmit
grep -nE "15 ?min|filed in|no risk" messages/*/email.json | grep -iE "januaryReminder|marchReminder|aprilReminder|septemberReminder" || echo "NO BANNED CLAIMS"
```

Do not commit (the sandbox cannot write the worktree's git index). Report: files changed,
spec gaps and what you did, verification output verbatim, anything not done.
