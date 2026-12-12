# Reminders v2 — fix round 6 (2026-12-13)

On top of the current uncommitted work (PLAN, FIX-1..5). Implement exactly these; nothing else.

1. **EIN formed after the tax year does not qualify** (`src/lib/reminders.ts`, the qualifying-EIN
   filter in app code). `EinApplication.llcFormedDate` is free text (`String?`). Parse a year from
   it defensively: accept ISO `YYYY-MM-DD`, `YYYY-MM`, `YYYY`, and any value where exactly one
   4-digit year 1900–2100 appears. If a year is found and it is `> taxYear`, the row does not qualify
   (neither for eligibility nor for LLC names). Unparseable/null → unchanged (still qualifies by the
   purchase cutoff). Select `llcFormedDate` in the query. Add tests: formed 2027-01-05 / "2027" /
   "Jan 5, 2027" → excluded for taxYear 2026; "2026-11-30" → included; "soon" / null → included.
2. **September copy does not assert the extension was granted.** In all six locales, the September
   template must not state as fact that the customer "has an extension". English body 1:
   `We faxed your Form 7004 extension request for the {year} Form 5472 for {llc} on time. If it is
   accepted, your extended deadline is {date}.` Heading: `Your extended {year} Form 5472 deadline is
   coming up` stays. Subject: `Your {year} Form 5472 extended deadline: {date}`. Apply the same
   meaning to the text variant. Translate faithfully; keep the placeholder style. Update the English
   hash fixture for the September template.
3. **Public copy qualifiers.** `src/app/(marketing)/privacy/page.tsx`: an extension purchase counts
   toward reminders about a tax year only when it is for that year or an earlier one; an EIN counts
   only when the LLC was formed by the end of that tax year (when we know the formation date).
   `src/lib/faq.ts` `next-year-reminder` (+ `src/i18n/marketing/{en,de,zh-Hans}.json`, `en` identical
   to source): eligible customers *may* receive the after-deadline follow-up too.

Owned files: `src/lib/reminders.ts`, `src/lib/reminders.test.ts`, `messages/*/email.json`
(`septemberReminder.*` only), `src/lib/__fixtures__/email-english-sha256.json`, `src/lib/emailI18n.test.ts`
(only if needed), `src/app/(marketing)/privacy/page.tsx`, `src/lib/faq.ts`,
`src/i18n/marketing/{en,de,zh-Hans}.json`, FAQ snapshot files if they contain the changed answer.

Verification (paste verbatim):
```
npx vitest run src/lib/reminders.test.ts src/app/api/cron/routes.test.ts src/lib/emailI18n.test.ts src/lib/partner/clientMail.test.ts src/lib/legalPages.test.ts src/i18n
npx tsc --noEmit
```
Do not commit. Report: files changed, decisions, verification output verbatim.
