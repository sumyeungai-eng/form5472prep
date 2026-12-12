# Reminders v2 — fix round 3 (2026-12-12)

On top of the current uncommitted work (PLAN, FIX-1, FIX-2). Implement exactly these; nothing else.

## Fixes

1. **Restore the weakened test.** In `src/lib/reminders.test.ts` an existing exact assertion on the
   arguments passed to the send function lost its `email` and `locale` checks. Put them back so a
   regression that emails the wrong address or language fails.

2. **Remove the prefill promise everywhere.** The reminder CTA (magic link → `/start` → signed-in
   "continue" → `src/app/(app)/filings/new/route.ts`) creates a draft WITHOUT copying last year's
   details, so "we'll carry your previous answers forward" / "we've kept your previous LLC and owner
   details" is false. Delete those sentences from every reminder template (January, March,
   September; HTML and text) in all six locales, delete the now-unused prefill message keys, and
   remove `hasPreviousFiling` from `ReminderArgs` and `runCampaign` plus its tests. Do NOT change the
   filings/new route. Do not replace the sentence with any other claim.

3. **US-citizen EIN owners are not foreign-owned.** `EinApplication.ownerCitizenship` (string) —
   read how the EIN intake stores it (country code or name; check the intake form/schema). An EIN
   application whose `ownerCitizenship` is the United States (normalise case/whitespace; match every
   stored form of "US"/"USA"/"United States") does not qualify. `null`/unknown still qualifies.
   Apply in the Prisma `where` if the stored form is a fixed set; otherwise filter in app code.

4. **Closed LLCs are not reminded.** `Filing.isFinalReturn` + `taxYears` mark a final return.
   A direct paid filing with `isFinalReturn: true` whose highest tax year is `< taxYear` means that
   LLC is closed. For january/march/april: compute the user's candidate LLC names (direct paid
   filings + qualifying EIN rows), normalised (trim, lowercase); drop names that are closed; if a user
   had at least one name and every name is closed, exclude the user. Closed names are also removed
   from `previousLlcNames`. A user with no names at all is unaffected. September is unaffected (a
   valid extension for `taxYear` means the entity existed that year).

5. **March copy states the deadline, not a day count.** The March subject, heading and body say
   "30 days" / "about 30 days", which is wrong when the cron runs 31 days out or staff send it on
   another date. In all six locales replace the day count with the actual deadline date (already
   passed in as a value). English subject: `Your {year} Form 5472 is due {date}`; heading:
   `Your {year} Form 5472 deadline is coming up`; body: state the deadline date with no count.
   Keep existing placeholder style.

6. **Privacy wording** (`src/app/(marketing)/privacy/page.tsx`, reminders paragraph): say eligible
   customers *may* receive the September reminder (opted-out customers do not).

## Tests

Cover 3 (US citizen excluded; non-US and null included), 4 (only-closed user excluded; closed + open
LLC user included with only the open name; closed final return in a year ≥ taxYear does not count),
5 (March text contains the deadline date and no "30"), 1 (restored assertion). Update the English
hash fixture only for templates whose output changed.

## Files (owned)

`src/lib/reminders.ts`, `src/lib/reminders.test.ts`, `src/lib/email.ts` (reminder section),
`src/lib/emailI18n.test.ts`, `src/lib/__fixtures__/email-english-sha256.json`,
`messages/*/email.json` (reminder keys only), `src/app/(marketing)/privacy/page.tsx`.

## Verification (paste verbatim)

```
npx vitest run src/lib/reminders.test.ts src/app/api/cron/routes.test.ts src/lib/emailI18n.test.ts src/lib/partner/clientMail.test.ts src/lib/legalPages.test.ts
npx tsc --noEmit
grep -nE "15 ?min|filed in|no risk|30 days|carry|kept your previous" messages/en/email.json | grep -iE "januaryReminder|marchReminder|aprilReminder|septemberReminder" || echo "NO BANNED CLAIMS"
```

Do not commit. Report: files changed, gaps and decisions (incl. the stored citizenship format you
found), verification output verbatim.
