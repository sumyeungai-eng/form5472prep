# Session log — 2026-12-13 · Yearly reminder emails v2

**Worktree:** `~/Developer/f5472-wt/reminders-v2` · **Branch:** `feat/reminders-v2` (off `origin/main` 3c020ac) → merged to `main`.
**Owner ask:** review the "file again next year" reminder system, then fix every gap found. Codex wrote the code; Opus architected and reviewed.
**Why now:** the system had never sent (paid filings began May 2026); first real send is the January cron on **12 Jan 2027**.

## What shipped
Four campaigns in `src/lib/reminders.ts` (crons in `vercel.json`, 14:00 UTC):

| Campaign | Cron | Audience |
|---|---|---|
| january | 12 Jan | qualifying customers, tax year not yet filed, no valid 7004 |
| march | 15 Mar | same |
| april (new) | 22 Apr | same, after the deadline ("has passed" + $25,000 warning) |
| september (new) | 15 Sep | customers with a timely, delivered 7004 we faxed for that year |

**Qualifying customer** = not opted out, no partner filing of any status, and at least one of: a paid
direct filing whose earliest tax year ≤ target year; a paid, uncancelled EIN order (`businessType`
LLC or null, members 1 or null, owner not a known US citizen, paid before 1 Jan of target+1, formed
by the target year when the free-text formation date parses); a paid extension order for the target
year or earlier. ITIN-only buyers never qualify. Accounts whose every named LLC filed a final return
before the target year are skipped.

Other changes: partner mail guard (`src/lib/partner/clientMail.ts`) drops all five reminder kinds for
any recipient with a partner filing, including mixed accounts; abandoned-draft email excludes partner
drafts/accounts; copy in all six locales loses the "filed in ~15 minutes", "no risk of penalties",
"30 days" and prefill promises; September says the 7004 was faxed on time and "if accepted";
admin run route validates `taxYear` and the admin screen shows campaign errors; privacy page and FAQ
(`next-year-reminder`, + en/de/zh-Hans catalogs) describe the real behaviour.

## Contracts — do not break
- Extension validity = paid, uncancelled, `taxYear` set, `faxDeliveredAt` set, and
  `isExtensionValid(taxYear, null, { filed: "yes", transmittedAt: irsFilingDate(faxDeliveredAt) })`.
  `transmittedAt` must be a DATE (America/Denver calendar day), never the raw fax timestamp.
- Live (non-dry) sends are refused: before the tax year ends; january/march after the original
  deadline; april before it or > 183 days after; september after the extended deadline. Dry runs are unguarded.
- Only a Prisma `P2002` on the `ReminderSent` claim is skipped silently; other errors land in `errors`.
- New reminder email kinds must be added to `DROP_KINDS`/reminder set in `clientMail.ts`, or a partner receives their client's mail.
- Reminder copy must make no filing-time claim, no prefill promise (the signed-in CTA `/filings/new` does not prefill), no penalty-relief promise.

## Verification
- Targeted vitest (reminders, cron routes, admin run route, emailI18n, clientMail, legalPages, i18n, FAQ tests): **35 files / 913 tests pass**; `tsc --noEmit` clean; `next build` passes.
- Reviews: 10 rounds of independent Opus (`deep-reasoner`) + read-only Codex review, same brief, no cross-showing. Round 10: **both SHIP**. Specs: `docs/plans/PLAN-2026-12-12-reminders-v2.md` + `FIX-1..9`.

## Open
**Owner:**
- Before 12 Jan 2027, press **Dry run** on `/admin/reminders` (January, tax year 2026) to see the real audience size.
- Recommended follow-up: make `/filings/new` copy last year's details (as `POST /api/filings` does), then the emails can promise it again.

**Follow-ups (not done, deliberately):** coverage is per account, not per LLC; no provider idempotency key
(a send timeout can duplicate on retry); free-text intake fields matched heuristically (citizenship,
formation date, LLC names); older non-reminder copy still claims prefill/time (fax-delivered email,
`landing-pages.ts`, `/form-5472-filing`, `services-pages.ts`, chat prompt); suppressed partner sends count
as "sent" in the result; German March "Ihr/Ihre Form 5472" inconsistency; `ReminderSent.campaign` schema comment says "january | march".

## Lane notes
- Codex `workspace-write` cannot write a linked worktree's git index: it cannot commit; the architect commits.
- zsh applies `:r`-style modifiers to `"$VAR:path"` — use `"${VAR}:path"` in `git show` calls.
- Line-based grep cannot check nested JSON copy; parse the catalogs instead.
- Reviewers kept finding new edge cases each round; an explicit "Bar" and an "Already decided" list in the brief is what made them converge.
- CI runs the FULL suite. The first push (acb9900) went red: a module-level map of the reminder senders broke ~10 tests that mock `@/lib/email` without them. Fixed by resolving the sender inside `runCampaign`. Before pushing a change to a widely-mocked module, run the full suite (or grep every `vi.mock`/`vi.doMock` of it).
- Follow-up (owner said yes): CI ran Node 20, but `src/lib/email.test.ts` (another session's Trustpilot change, de977e1) uses `Promise.withResolvers` (Node 22+), so every push went red. Bumped `.github/workflows/ci.yml` to Node 22; production (Vercel) Node setting is separate and untouched.
