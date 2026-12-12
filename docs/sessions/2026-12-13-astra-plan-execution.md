# 2026-12-13 — Astra SEO plan executed + Trustpilot privacy fix + spreadjam AEO tooling

**Checkout/branch:** worktree `~/Developer/f5472-wt/astra-a`, branch `astra-a` (merges `astra-b`, `astra-c`, `x-tp`, `x-aeo`) → `main`. Writer: Codex gpt-6.2-sol lanes; reviewers: Opus (deep-reasoner) + Codex gpt-6.3-astra read-only.

## What shipped
- **Plan `docs/plans/PLAN-astra-seo-20261212.md` (bloggersarvesh)** — IRS Instructions for Form 5472 Rev. 12/2026 copy refresh (Part VII 38a–c §1059A; 41a FDDEI rename); `/irs-form-5472` aligned with the reportable-transaction rule; calculator "What to do next" blocks; worked 1f/1g/1h example; /pricing two-year example via price helpers; service-boundary sentence (owner wording) in faq.ts, services-pages, reasonable-cause post + en.json catalog; partner vs retail labels; internal links; "wizard"→"intake form"; sitemap/JSON-LD date consistency; `.md` rewrite now excludes /api /admin /portal.
- Source labels no longer carry a revision number (their LAST_REVIEWED dates predate Rev. 12/2026).
- `/form-5472-instructions` meta description now "(revised December 2026)" — **owner approved this one meta edit 2026-12-13**.
- Line 38c: answered whenever line 37 is Yes; statement only if 38a/38b Yes (checked against irs.gov/instructions/i5472 on 2026-12-13).
- **Trustpilot (x-tp):** the fax-delivered customer email no longer BCCs the AFS address (a BCC got the 7-day sign-in link + fax receipt). A separate minimal email TO the AFS address carries only the escaped snippet (email, name, filing id). Invitations stay on (owner decision 2026-10-08).
- **Spreadjam plan tooling (x-aeo):** `docs/seo/aeo/persona-questions.tsv`, `scorecard-v2.tsv` + README 3-run protocol, `scripts/aeo/score-scorecard.mjs` (+ `src/lib/aeo-scorecard.test.ts`), `post-payment-discovery-design.md` (design only). Q01–Q14/F01–F03 untouched.
- Docs: `docs/reviews/irs-f5472-rev-2026-12-generator-impact.md`, `docs/seo/aeo/gsc-indexing-2026-12-12.md`, `docs/plans/PLAN-astra-aeo-spreadjam-20261212.md`.
- Verified: tsc clean; 57 targeted test files / 1213 tests; `next build` exit 0. Reviews: Opus SHIP on TP+AEO; final astra-a findings (38c, scheduled-post dates, updated dates) fixed in 28f616c.

## Contracts
- Do NOT swap `public/forms/f5472.pdf` for the Rev. 12/2026 form: field names shift (address split, page-3 checkboxes renumbered) — the generator would write wrong boxes (see docs/reviews/irs-f5472-rev-2026-12-generator-impact.md). Filing system; owner-gated.
- Trustpilot: never BCC AFS on a customer email again; AFS gets its own snippet-only email.
- Scheduled blog posts: `updated` must never precede `date`.

## Open — owner-gated
1. Which form revision TY2025 returns must use (IRS doesn't say) → versioned templates if the new one is required.
2. Trustpilot: confirm the first live invite appears in Trustpilot Business → Invitation history. Whether to drop the `!attachCopy` skip (customers with "copy to client" get no invite).
3. Checkout 400 gate for incomplete drafts vs never-block-payment — being handled in the `w4-intake` lane (do not touch from here).
4. Signed-in /start card drops tier/src; remaining boundary-wording contradictions (/diirsp, /late-form-5472, contact FAQ, chat, DE/zh).
5. 747live.bet canonical on 2 money pages — re-inspect in GSC 2026-12-16.
6. About-page facts; ElevenLabs reconnect for videos.

## Follow-ups
- Re-fax of a CONFIRMED filing can trigger a second invite (pre-existing, also true with the old BCC) — add a per-filing invite claim if it matters.
- Dec 14 five-engine retest; first scorecard-v2 run (3 runs × engine) per the spreadjam plan.

## Lane notes
- Codex workspace-write can't commit in worktrees; Claude commits. Reviewers disagreed on 38c — settled by reading IRS text, not by vote.

## Addendum — owner "fix all" (same day)
- **Trustpilot (shipped f024226):** copy-to-client customers invited too; at most one invite per filing (`claimTrustpilotInvite`: EmailLog check + `IdempotencyRecord` scope `trustpilot_invite`, never expires); filings from the BCC era (accepted `fax_delivered` before `TRUSTPILOT_BCC_ERA_END` = 2026-12-12T17:25Z) count as invited; AFS send bounded at 10 s. **Contract:** the cutoff must never be in the future (test asserts) — it would block all new invites.
- **Service-boundary copy (this push):** ~35 surfaces + chat prompt + 25 blog posts agree with the owner sentence. **Product fact all copy must match:** ONE PDF package per filing covering all selected years (one cover letter, each year's 1120 + 5472 + Part V, a reasonable-cause statement per year), faxed ONCE, one receipt. DIIRSP eligibility always qualified (no exam/investigation/IRS contact). "15 minutes" = the questionnaire only. Priority email support = Express only (pricing.ts).
- `POST /api/filings` reused drafts: valid tier replaces tier+price; funnelSource filled only when blank; writes ownership-scoped and non-fatal. Signed-in /start unchanged (still /filings/new).
- Reviews: Opus SHIP (wording + TP2); Astra's residual copy items fixed before push.

### Still open
- **IRS Rev. 12/2026 generator support:** spec `docs/specs/irs-f5472-rev-2026-12-template.md` — blocked until `fix/w4-intake` (uncommitted generatePackage.ts edits) lands.
- **Intake/wizard copy** (w4-intake lane owns it): year picker, late-year explanation and review summary should say one package with a statement per missed year without a penalty notice; replace any "penalty protection" promise with "the statement requests relief"; qualify the shared late-filing feature label in src/lib/pricing.ts:63.
- `src/lib/emailBinding.test.ts` fails on main since acb9900 (reminders-v2): the `@/lib/email` mock lacks `sendJanuaryReminderEmail` — reminders lane to fix.
- DE/zh catalogs not updated (translation off).
