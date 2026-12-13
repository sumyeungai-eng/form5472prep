# Reminders v2 — fix round 2 (2026-12-12)

On top of the current uncommitted work (PLAN + FIX-1). Implement exactly these; nothing else.

## Fixes

1. **Fax delivery time → filing date (the main bug).** `isExtensionValid()` and
   `effectiveDueDateUtc()` in `src/lib/schemas.ts` require `transmittedAt` to be a DATE-ONLY value
   (UTC midnight of the transmission day — see the INVARIANT comment there). `faxDeliveredAt` is a
   wall-clock instant, so a Form 7004 delivered at 15:00 UTC on the due date currently counts as late.
   In `src/lib/reminders.ts` add one small exported helper, e.g.
   `export function irsFilingDate(at: Date): Date` = UTC midnight of `at`'s calendar date in
   `America/Denver` (the IRS Ogden, Utah fax unit). Use `Intl.DateTimeFormat` with `timeZone`
   (no new dependency). Use the helper's result — never the raw `faxDeliveredAt` — both for the
   validity check and for the `extensionTransmittedAt` passed to the September email. Do not change
   `schemas.ts`. Comment the why in one line.
2. **EIN names honour the cutoff.** `previousLlcNames` for january/march/april must use only the
   EIN rows that pass the same `paidAt < cutoff` test used for eligibility.
3. **Failed claim rollback is reported.** In `runCampaign`, if the `reminderSent.deleteMany`
   rollback after a failed send throws, push an extra entry to `result.errors` saying the claim could
   not be released (so staff can delete the row and retry) instead of swallowing it.
4. **No September run after the extended deadline.** For a NON-dry-run `september` campaign, if
   `Date.now()` is at or after the extended due date + one day
   (`effectiveDueDateUtc(taxYear, null, { filed: "yes", transmittedAt: null })` + 86 400 000 ms),
   send nothing and return `attempted: 0` with one error
   `{ userId: "-", message: "september reminder after the extended deadline" }`. Mirror the April guard.
5. **Partner guard for mixed accounts** (`src/lib/partner/clientMail.ts`). Reminder policy is: any
   account with a partner filing gets no reminder at all. In `partnerClientRoute`, for the reminder
   kinds only (`january_reminder`, `march_reminder`, `april_reminder`, `september_reminder`,
   `abandoned_draft_reminder`), drop the email when the recipient has ANY partner filing — before the
   "they also have their own filing" exception that lets other mail through. Every other kind
   (including `magic_link`) keeps today's behaviour exactly. Return whatever "drop" result the
   function already uses for DROP_KINDS.
6. **Privacy copy** (`src/app/(marketing)/privacy/page.tsx`, the reminders paragraph): do not say
   extension holders get September "instead". Say the January, March and April reminders stop once a
   timely Form 7004 extension is on record, and such customers get a September reminder before the
   extended deadline.

## Tests

- `reminders.test.ts`: `irsFilingDate` — 2027-04-15T15:00Z → 2027-04-15; 2027-04-16T03:00Z (still
  15 April in Denver) → 2027-04-15. Audience: a 7004 delivered at 2027-04-15T15:00Z for tax year 2026
  is VALID (excluded from april, included in september with the extended deadline); one delivered
  2027-04-16T18:00Z is NOT valid. EIN bought after the cutoff is not named. Rollback failure appears
  in `errors`. Live september after the extended deadline sends nothing; dry run still counts.
- `emailI18n.test.ts`: if it builds a September email with a midnight `extensionTransmittedAt`,
  also check a daytime value renders the same October date (update the hash fixture only if output changes).
- `clientMail.test.ts`: a recipient with a partner filing AND their own direct filing → every
  reminder kind dropped; `magic_link` to the same recipient still NOT dropped.

## Files (owned)

`src/lib/reminders.ts`, `src/lib/reminders.test.ts`, `src/lib/partner/clientMail.ts`,
`src/lib/partner/clientMail.test.ts`, `src/lib/emailI18n.test.ts`,
`src/lib/__fixtures__/email-english-sha256.json` (only if output changes),
`src/app/(marketing)/privacy/page.tsx` (+ legal-page test/snapshot only if one covers this text).

## Verification (paste verbatim)

```
npx vitest run src/lib/reminders.test.ts src/app/api/cron/routes.test.ts src/lib/emailI18n.test.ts src/lib/partner/clientMail.test.ts
npx vitest run $(git ls-files 'src/**/*legal*test*' 'src/**/privacy*test*' | tr '\n' ' ')
npx tsc --noEmit
```

Do not commit. Report: files changed, gaps and decisions, verification output verbatim.
