# Reminders v2 — fix round 5 (2026-12-13)

On top of the current uncommitted work (PLAN, FIX-1..4). Implement exactly these; nothing else.

1. **Extension-only eligibility respects the tax year** (`src/lib/reminders.ts`). FIX-4 made any paid
   extension qualify a user for january/march/april. A customer whose LLC was formed in 2027 and who
   bought a 2027 extension would then be told their 2026 return is overdue. A paid extension
   qualifies a user for reminders about `taxYear` only when its `taxYear` is not null and is
   `<= taxYear` (the LLC existed that year). Its `llcName` joins the candidate names only under the
   same condition. Valid-extension exclusion and September are unchanged.
2. **April guard uses the IRS calendar day.** The live-send guard for `april` must compare the
   IRS filing day of "now" — `irsFilingDate(new Date())` (America/Denver calendar date, already in
   this file) — against the rolled original due date: send only when that IRS day is strictly after
   the due day. Apply the same IRS-day comparison to the january/march ("after the deadline") and
   september ("after the extended deadline") guards so all four guards share one rule; keep dry runs
   unguarded. Keep using the shared due-date helpers for the dates themselves.
3. **French deadline wording.** In `messages/fr/email.json`, the January reminder strings that say
   *avant le* {date} (HTML and text variants) must say *au plus tard le* {date}. Check the other
   reminder keys in the French file for the same pattern and fix them the same way. Update English
   hash fixtures only if English output changes (it should not).
4. **Public copy.** `src/lib/faq.ts` `next-year-reminder` answer and its three catalog copies
   (`src/i18n/marketing/{en,de,zh-Hans}.json`, kept identical to the source for `en`): eligible
   customers *may* receive the September reminder. `src/app/(marketing)/privacy/page.tsx`: the
   extension rule applies to a timely Form 7004 faxed through us and delivered.
5. **Tests** (`src/lib/reminders.test.ts`): extension for a later tax year does not qualify; for the
   same or an earlier year (with a later-year invalid ext) it does; null-year extension does not.
   Guards on a ROLLED due day (e.g. tax year 2027, due 18 Apr 2028): live april at
   2028-04-19T03:00Z (still 18 Apr in Denver) sends nothing; at 2028-04-19T12:00Z it sends; live
   march at 2028-04-18T20:00Z sends; at 2028-04-19T12:00Z it does not. Equivalent september check on
   the rolled extended day.

Owned files: `src/lib/reminders.ts`, `src/lib/reminders.test.ts`, `messages/fr/email.json`,
`src/lib/faq.ts`, `src/i18n/marketing/{en,de,zh-Hans}.json`, `src/app/(marketing)/privacy/page.tsx`,
plus FAQ snapshot files if they contain the changed answer.

Verification (paste verbatim):
```
npx vitest run src/lib/reminders.test.ts src/app/api/cron/routes.test.ts src/lib/emailI18n.test.ts src/lib/partner/clientMail.test.ts src/lib/legalPages.test.ts src/i18n
npx tsc --noEmit
```
Do not commit. Report: files changed, decisions, verification output verbatim.
