# Reminders v2 — spec (2026-12-12)

Branch `feat/reminders-v2`, worktree `~/Developer/f5472-wt/reminders-v2`, off `origin/main` 3c020ac.
Owner request: fix the yearly file-again reminder system before its first real send (12 Jan 2027).

## Objective

`src/lib/reminders.ts` emails past paying customers in January and March to file the next tax year.
Make five changes:

1. **Exclude partner clients.** A user who has ANY `Filing` with `partnerId != null` (any status)
   gets no reminder of any campaign. The partner owns that client relationship; a Form5472 Prep
   "file again with us" email goes around the partner and breaks white-label.
   Apply the same exclusion to `abandonedDraftAudience()`: a draft with `partnerId != null` must
   never trigger the abandoned-draft email, and nor may any draft of a user who has any partner filing.
2. **Include EIN and ITIN buyers.** Today only users with a paid `Filing` are eligible. Also make
   eligible any user who has a *paid* `EinApplication` or `ItinApplication` whose `paidAt` is before
   1 January UTC of `taxYear + 1` (bought during or before the tax year being reminded about).
   "Paid" for an application = `paidAt != null AND status != CANCELLED`. Applications with
   `userId == null` are skipped (no account → no magic link / unsubscribe) — add a
   `shortcut:` comment saying so.
3. **Extension-aware.** A user with a paid `ExtensionApplication` (same "paid" definition) whose
   `taxYear == taxYear` is on an extension: exclude them from `january`, `march` and `april`.
   An `ExtensionApplication` with `taxYear == null` excludes nobody (add a `shortcut:` comment).
   New campaign **`september`**: audience = users with such a paid extension for `taxYear`
   (and `userId` set), not opted out, no partner filings, not already filed for `taxYear`, not
   already sent `september` for `taxYear`. Its deadline is the EXTENDED due date from the shared
   rule in `src/lib/schemas.ts` (`effectiveDueDateUtc` / `filingDueDateUtc` — read them; never
   hardcode a date; weekend roll-forward must come from the shared rule).
4. **Post-deadline touch.** New campaign **`april`**: same audience rules as january/march
   (incl. extension exclusion). Sent a week after the original deadline.
5. **Wording.** The January and March emails promise "filed in ~15 minutes" / "~15 minutes from
   start to faxed-with-the-IRS". House rule: never claim a filing time ("filed in X"). Remove every
   such time claim from the reminder keys (`januaryReminder.*`, `marchReminder.*`, HTML and text
   variants) in ALL six locales (`messages/{de,en,es,fr,zh-Hans,zh-Hant}/email.json`), translating
   faithfully. Do not add any new time or turnaround claim anywhere.

## Rules that stay as they are

- `alreadyFiled`: a paid `Filing` (any `partnerId`) whose `taxYears` includes `taxYear` excludes the user.
- Opt-out (`emailMarketingOptOut`), one-send-per-(user, year, campaign) via `ReminderSent`, the
  claim-before-send / roll-back-on-failure pattern, magic link + `?next=` start path with
  `utm_campaign=<campaign>-reminder`, unsubscribe link, `List-Unsubscribe` headers.
- `taxYearForSend()` (send year − 1) applies to all four campaigns.
- `previousLlcNames`: distinct non-blank names from the user's paid direct filings, paid EIN
  applications' `llcName`, and paid extension applications' `llcName`.

## Files (owned — touch nothing else)

- `src/lib/reminders.ts`, `src/lib/reminders.test.ts`
- `src/lib/email.ts` — reminder section only: add `sendAprilReminderEmail`, `sendSeptemberReminderEmail`
  mirroring the existing two (same `ReminderArgs`; September gets the extended deadline).
- `messages/*/email.json` — `januaryReminder.*`, `marchReminder.*`, new `aprilReminder.*`, `septemberReminder.*` keys only
- `src/lib/emailI18n.test.ts` (add the two new kinds wherever the existing two are listed)
- `src/app/api/cron/april-reminder/route.ts`, `src/app/api/cron/september-reminder/route.ts` (new; copy march's shape)
- `src/app/api/cron/routes.test.ts`
- `vercel.json` — add `/api/cron/april-reminder` `"0 14 22 4 *"` and `/api/cron/september-reminder` `"0 14 15 9 *"`
- `src/app/api/admin/reminders/run/route.ts` — accept all four campaigns
- `src/app/admin/reminders/CampaignControls.tsx`, `src/app/admin/reminders/page.tsx`,
  `src/app/admin/reminders/list/page.tsx` — only where they enumerate campaigns
- `src/app/(marketing)/privacy/page.tsx` (+ its snapshot) — ONLY if it describes who gets reminder
  emails or when; then make it match the new behaviour. Privacy copy must match code.

No Prisma schema change, no migration. Do not touch signing, pricing, partner portal, or any other email.

## Interfaces

```ts
export type Campaign = "january" | "march" | "april" | "september";
export async function findEligibleUsers(campaign: Campaign, taxYear: number): Promise<EligibleUser[]>;
export async function runCampaign(args: { campaign: Campaign; taxYear?: number; dryRun?: boolean }): Promise<CampaignResult>;
// email.ts
export async function sendAprilReminderEmail(args: ReminderArgs): Promise<...>;      // same return as the others
export async function sendSeptemberReminderEmail(args: ReminderArgs): Promise<...>;
```

Keep queries bounded: one `prisma.user.findMany` per campaign that eager-loads the needed relations
(filings, einApplications, itinApplications, extensionApplications — use the real relation names
from `prisma/schema.prisma`), then filter in app code as today. No N+1.

## English copy for the new emails (`messages/en/email.json`)

`aprilReminder`:
- subject: `The {date} deadline for your {year} Form 5472 has passed`
- heading: `Your {year} Form 5472 deadline has passed`
- body 1: `The {date} deadline for the {year} Form 5472 for {llc} has passed. If you haven't filed it yet, file as soon as you can.`
- callout: `The IRS can charge a $25,000 penalty for each Form 5472 that is filed late or not filed. Filing sooner is better than waiting.`
- body 3: `Already filed, or on an extension? You can ignore this email.`
- CTA label: `File my {year} return now`

`septemberReminder`:
- subject: `Your extended {year} Form 5472 is due {date}`
- heading: `Your extended {year} Form 5472 deadline is coming up`
- body 1: `You have an extension for the {year} Form 5472 for {llc}. The extended deadline is {date}.`
- callout: `An extension gives you more time to file, not more time to pay any tax. The extended deadline cannot be extended again.`
- body 3: `We've kept your previous LLC and owner details on file, so you can start quickly.`
- CTA label: `File my {year} return`

Use the existing placeholder style of the file (`{v0}`, `{tag0}` …) consistently with the existing
reminder keys. Translate both into the other five locales. No promise of penalty relief, no time claim.

## Verification (run all; paste the real output in your report)

```
npx vitest run src/lib/reminders.test.ts src/app/api/cron/routes.test.ts src/lib/emailI18n.test.ts
npx tsc --noEmit
grep -nE "15 ?min|filed in" messages/*/email.json | grep -iE "januaryReminder|marchReminder|aprilReminder|septemberReminder" || echo "NO TIME CLAIMS"
```

Tests to add in `src/lib/reminders.test.ts` (follow its existing mocking style):
partner-filing user excluded; EIN buyer paid before cutoff included, paid after cutoff excluded,
unpaid or CANCELLED excluded, `userId` null skipped; ITIN same; extension holder excluded from
january/march/april and included in september; september skips users already filed;
abandoned-draft audience excludes partner drafts.

## Report format

1. Files changed (list). 2. Any spec gap you hit and what you did. 3. Verification output verbatim.
4. Anything you deliberately did NOT do. Commit locally on `feat/reminders-v2` with a clear message; do not push.
