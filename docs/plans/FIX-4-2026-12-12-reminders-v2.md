# Reminders v2 — fix round 4 (2026-12-12)

On top of the current uncommitted work (PLAN, FIX-1..3). Implement exactly these; nothing else.

## Fixes

1. **Only LLC EINs qualify** (`src/lib/reminders.ts`, the paid-EIN filter). The EIN form offers
   "LLC", "Corporation" and "Sole proprietorship" and stores `EinApplication.businessType` as given
   (check the exact stored strings in `src/app/(marketing)/ein/apply/page.tsx` and
   `src/app/api/ein-application/route.ts`). An EIN application qualifies only when `businessType` is
   the LLC value or `null`. Combine with the existing members clause under `AND` (two `OR`s cannot
   share one object). The same filtered rows feed both eligibility and the email's LLC names.
2. **Broader US-citizenship match** (`isUsCitizenship`). Still free text; null/unknown still
   qualifies. Treat as US: after lowercasing and trimming, any value where `us`, `usa`, `u.s.`,
   `u.s.a.`, `united states`, `united states of america` or `american` appears as a whole word or
   inside parentheses — e.g. "US", "USA", "United States (US)", "American", "US citizen",
   "UK/US", "dual: UK and US". Do not match substrings inside other words (e.g. "Russia",
   "Australia", "Belarus", "Cyprus", "Mauritius").
3. **No January/March send after the deadline.** Mirror the April/September guards: a NON-dry-run
   `january` or `march` campaign at or after the original due date + one day sends nothing and
   returns `attempted: 0` with one error `{ userId: "-", message: "<campaign> reminder after the deadline" }`.
   Use the same shared check the April guard uses. Dry runs still count.
4. **Extension-only buyers get the normal reminders.** For january/march/april, add a paid
   `ExtensionApplication` (any tax year) to the eligibility `OR`. A *valid* extension for `taxYear`
   still excludes the user exactly as now. Its `llcName` joins the candidate LLC names (and the
   closed-LLC rule applies to it like the others).
5. **An unnamed open filing counts as an open LLC.** In the closed-LLC rule, a direct paid filing
   that is NOT a final return-before-`taxYear` and has no `llcName` means the account still has an
   open entity: never exclude that user for "all named LLCs closed".
6. **Public copy matches the code.**
   - `src/lib/faq.ts`, entry `next-year-reminder`: say we send reminders in January and March
     before the original deadline, a follow-up after it if the filing is still outstanding, and a
     September reminder for customers with a timely extension filed through us. Remove the
     pre-fill claim. Fix its `source` to point at `src/lib/reminders.ts` and the four crons in
     `vercel.json`. Update the FAQ snapshot (`src/app/(marketing)/__snapshots__/faq.json`, and any
     other snapshot that contains this answer) by running the snapshot test's update command.
   - `src/app/(marketing)/privacy/page.tsx` reminders paragraph: EIN purchases count only for an LLC
     with one member and an owner not known to be a US citizen; the September reminder goes to
     customers whose timely Form 7004 we faxed and that was delivered.

## Tests

Corporation and Sole proprietorship EIN excluded, LLC and null included; the citizenship cases in
item 2 (US forms excluded; Russia, Australia, Belarus, Cyprus, Mauritius, null included); live
january and march after the deadline send nothing, dry run still counts; extension-only buyer with a
late/undelivered extension gets april; unnamed open filing + named closed filing user is NOT excluded.

## Files (owned)

`src/lib/reminders.ts`, `src/lib/reminders.test.ts`, `src/lib/faq.ts`, FAQ snapshot files that
contain the changed answer, `src/app/(marketing)/privacy/page.tsx`.

## Verification (paste verbatim)

```
npx vitest run src/lib/reminders.test.ts src/app/api/cron/routes.test.ts src/lib/emailI18n.test.ts src/lib/partner/clientMail.test.ts src/lib/legalPages.test.ts
npx vitest run $(git grep -l "faq" -- 'src/**/*.test.ts' 'src/**/*.test.tsx' | tr '\n' ' ')
npx tsc --noEmit
```

Do not commit. Report: files changed, the exact stored `businessType` values, decisions, verification output verbatim.
