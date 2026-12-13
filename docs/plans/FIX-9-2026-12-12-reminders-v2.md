# Reminders v2 — fix round 9 (2026-12-13)

On top of the current uncommitted work (PLAN, FIX-1..8). Implement exactly these; nothing else.

1. **Live runs only for a finished tax year** (`src/lib/reminders.ts`, `runCampaign`). A NON-dry-run
   campaign of any kind whose IRS day of "now" (`irsFilingDate(new Date())`) is before 1 January of
   `taxYear + 1` sends nothing and returns `attempted: 0` with one error
   `{ userId: "-", message: "tax year <taxYear> has not ended" }`. Dry runs unaffected. Tests: live
   january for 2026 on 2026-12-13 sends nothing; on 2027-01-12 it sends; live january for 2027 on
   2027-01-12 sends nothing.
2. **Admin screen shows errors** (`src/app/admin/reminders/CampaignControls.tsx`). After a run, when
   the result has `errors`, show them (message, and userId when not "-") under the result instead of
   only "Sent: N". Keep the existing confirm dialog and styling conventions of the file.
3. **FAQ qualifier.** `src/lib/faq.ts` `next-year-reminder` answer (+ `src/i18n/marketing/{en,de,zh-Hans}.json`,
   `en` identical to source): say the reminders go to *eligible* customers (opening sentence too).
   Update FAQ snapshots if any contain the answer.
4. **September test that tells the paths apart** (`src/lib/emailI18n.test.ts` or `reminders.test.ts`):
   render the September email for tax year 2027 with a timely `extensionTransmittedAt` and assert
   the October date appears; render it with a LATE one and assert the sender throws or refuses
   (whichever the code does — read `sendSeptemberReminderEmail`; if it currently accepts a late date,
   make it throw `Error("september reminder needs a valid extension")` and test that).

Owned files: `src/lib/reminders.ts`, `src/lib/reminders.test.ts`, `src/lib/email.ts` (September
sender only), `src/lib/emailI18n.test.ts`, `src/app/admin/reminders/CampaignControls.tsx`,
`src/lib/faq.ts`, `src/i18n/marketing/{en,de,zh-Hans}.json`, FAQ snapshot files if needed.

Verification (paste verbatim):
```
npx vitest run src/lib/reminders.test.ts src/app/api/cron/routes.test.ts src/app/api/admin/reminders src/lib/emailI18n.test.ts src/lib/partner/clientMail.test.ts src/lib/legalPages.test.ts src/i18n
npx tsc --noEmit
```
Do not commit. Report: files changed, decisions, verification output verbatim.
