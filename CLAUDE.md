# form5472prep.com — rules every Claude/Codex session must follow

## Deploying (read this before touching production)
- **Production = whatever is on `origin/main`.** Vercel is git-linked
  (`sumyeungai-eng/form5472prep`, production branch `main`) and auto-deploys
  every push to `main`. **To deploy: `git push origin main`. Nothing else.**
- **NEVER run `vercel --prod` / `vercel deploy --prod` in this repo.** A CLI
  deploy publishes your local tree — including branches and uncommitted files
  that are NOT on `main` — and the next push (or another session's CLI deploy)
  silently reverts it. This has already wiped live pages three times
  (2026-08-27 `/contact`; 2026-09-04 all tool + provider pages, when a
  branch deploy from `claude/hk-tax-filing-website-*` replaced `main`).
- Feature branches are fine locally; they must be **merged to `main` and
  pushed** to reach production. If you need a preview, use a Vercel preview
  deployment (plain `vercel`, no `--prod`) or push the branch and use the
  branch preview URL.
- The `hktax/` app is a separate product. It must not be deployed to the
  form5472prep.com production project.

## Never block a customer from paying (owner rule, 2026-10-14)
- A customer must **always** be able to finish the wizard and pay, even when
  their information is incomplete, wrong or badly formatted. Owner's words:
  "make them pay first and then we can solve the issues after order is placed
  by correcting the details."
- Customer-side checks (wizard steps, the review / pre-flight step, the
  checkout API) may **warn and guide**, but must never block saving a step,
  advancing, or paying. Data problems are caught by staff after payment
  (admin pre-flight, Edit filing fields, reviewed-PDF upload).
- Anything that could make package generation throw at payment must be
  sanitised or defaulted so payment still succeeds and staff see a pre-flight
  finding instead. Staff-side gates (admin pre-flight, upload and fax gates)
  are fine.
- Every change touching the wizard, `src/lib/schemas.ts`, `src/lib/completeness.ts`,
  `src/app/api/checkout` or the customer pre-flight step must keep the pay
  path open — test that a deliberately bad-data order still reaches Stripe.

## Default completion checklist
- The owner wants completed website and content work released, not left only
  in a local branch. Unless the request explicitly says draft-only, local-only,
  or no deployment, finish by running the required tests and production build,
  merging the scoped work into `main`, and pushing `origin/main`.
- For blog work, check for completed drafts and scheduled posts that the owner
  asked to release; confirm each published post has its image, then verify the
  live article, image, sitemap, and RSS feed after the Git-linked deployment.
- Verify the affected public pages and the three production markers documented
  in `REPO-STATE.md`. Do not stop at a successful build or Git push.
- Write or update the latest file under `docs/sessions/` with the commit,
  deployment outcome, live verification, files changed, and anything still
  open. Keep durable cross-session rules in this `CLAUDE.md` file.
- Explicit user instructions such as “do not publish” or “leave as drafts”
  override this default. Never deploy unrelated or visibly unfinished work.

## Working in this repo alongside other sessions
- Several Claude sessions share this repo (blog production, SEO, hktax).
  Before a multi-file change run `git status --short`; never edit files you
  don't own; report dirt, don't clean it.
- **Session logs live in `docs/sessions/`.** Read the most recent one before
  starting work: it records which checkout/branch owns which files, what was
  shipped, and what is still open.
- **Every session that changes files must write one before it ends** —
  `docs/sessions/<YYYY-MM-DD>-<topic>.md`, committed with the work. Include:
  ownership table (checkout/branch → files), what shipped (commit range +
  live-verified evidence), contracts a future editor must respect, what is
  still open (owner decisions vs. follow-ups), and lane notes. This is how
  concurrent sessions avoid overwriting each other.
- **Update `docs/COWORK-UPDATES.md` in the same commit** when a release changes what
  customers or staff see or do (owner, 2026-12-22). Claude Cowork reads it for the
  current state: fix "Live now" and any instruction that is now wrong, then add a log
  entry. Plain English. The repo is public: no customer data and no security gaps.
- Never commit secrets. A remote URL containing a `ghp_…` token was found in
  one checkout's `.git/config` — use SSH remotes.

## Facts that must not drift
- The owner's U.S. SSN (since 2026-10-15) is stored ONLY encrypted
  (`Filing.ownerSsnCiphertext`, AES-256-GCM, key `PII_ENCRYPTION_KEY`) and is
  decrypted only in `src/lib/pdf/packageInput.ts` (lines 4b(1)/8b(1)) and the
  admin-website Reveal action. A partner may send it to the partner API (owner decision D3), which
  saves it the same way and returns the last 4 digits only. It never goes into an API response,
  email (incl. package attachments), log, change-log (masked only) or the
  plain-text ITIN field. See `docs/sessions/2026-10-15-ssn-capture.md`.
- Prices come from `src/lib/pricing.ts` (`TIERS`, `MULTI_YEAR_ADDON_CENTS`);
  never hardcode dollar figures in pages. Promo machinery exists but
  `PROMO_SOURCES` is empty (promo ended 2026-08-19).
- `+1-855-887-7737` is the **IRS Ogden fax line**, not our phone. Never emit it
  as `Organization.telephone`.
- Admin-bound mail goes to `env.adminEmail` / `env.supportEmail` (both default
  to support@form5472prep.com). `ADMIN_LOGIN_EMAIL` is a login identity, not a
  recipient.
- Blog/ops details: `docs/reviews/blog-*.md`; growth plan:
  `docs/marketing/growth-plan-2026-09.md`; Google Ads:
  `docs/marketing/google-ads-diagnosis-2026-08-16.md`.
- **Partner white-label** (`docs/sessions/2026-10-30-partner-white-label-p1.md`):
  a partner's end client never hears from or sees us. All client mail goes
  through `sendEmail()` with `log: { kind, filingId }`; the guard in
  `src/lib/partner/clientMail.ts` redirects it to the partner or drops it
  (new kinds redirect by default; it fails closed). Partners set their logo,
  name, colour, contact details and own web address on `/partner/branding`
  (`docs/sessions/2026-12-22-partner-branding.md`). Which hosts are partner
  portals is decided only in `src/config/partner-hosts.mjs` (address prefix, plus
  the neutral `NEXT_PUBLIC_PARTNER_PORTAL_HOST`), and `hostServesPartner()` ties
  a host to its own partner's filings. Only invite/intake/sign + `/api` exist
  there, and any new root-layout tracker/brand must check `onPortalHost()`.
  Colour intake UI with `accent`, not `blue-*`. Only the owning partner can pay
  for a partner filing.
  Links a partner emails to their own client go only through `src/lib/partner/clientLinkEmail.ts` (off until the
  partner opts in, `PARTNER_MAIL_FROM` is set and their links open on an address that is not ours).
- **Partner API** (`docs/partners-api.md`, `docs/sessions/2026-12-23-partner-api.md`): `/api/partner/v1` runs the
  dashboard's own routes as the key's partner (`asPartner`), so a rule added to a dashboard route applies to the API too.
  Responses are the explicit list in `apiFiling()`; never return a Prisma row. A partner can never sign
  (`isPartnerSigner`), and every sign link needs `signLinkRefusal()` before and `recordAttestation()` after.
  `submit` charges the partner's saved card (`src/lib/partner/card.ts`, `docs/sessions/2026-12-25-partner-api-payments.md`):
  while `Filing.chargingAt` is set, nothing may edit, delete or take payment for the draft.
  Status notices (`src/lib/partner/webhook.ts`, `docs/sessions/2026-12-27-partner-notices.md`) come from a cron that compares
  `apiStatus()` with `Filing.noticedStatus`; status-changing code never calls them. Changing `apiStatus()` sends notices.
  Finishing intake on a draft records `Filing.clientFinishedAt` and queues `filing.client_finished` separately from that status check
  (`docs/sessions/2026-12-30-partner-client-finished.md`).
  Test keys (`src/lib/partner/testMode.ts`, `docs/sessions/2026-12-27-partner-api-extras.md`): a test filing stays a hidden,
  unpaid `DRAFT` for ever and only `Filing.testStatus` moves. Any new list or count of filings needs `testStatus: null`.
  Form 7004 orders with a `partnerId` are in the partner's name and email, so mail about them never reaches the client.
  A changed call or field also changes `public/partner-openapi.json` (`openapi.test.ts` checks it).
- **Generator 2.4.0** (`docs/sessions/2026-11-02-generator-fix-spec.md`): the RCS
  formation state comes ONLY from `Filing.llcFormationState` (never an address
  field; omitted when missing; optional for customers). Pre-flight ends with the
  post-generation PDF validator `src/lib/pdf/validatePackage.ts` (A39–A51,
  W46–W47), which reads the produced PDF and must never throw.
- **Reviewed upload vs A32** (`docs/sessions/2026-11-03-reviewed-upload-a32.md`): A32 blocks
  releasing/faxing a GENERATED package only. A staff-uploaded reviewed PDF (`_reviewed_` key)
  skips A32 in `canReleaseToClient({ reviewedUpload: true })` and in the `retryFax` gate; the
  pre-flight override for other failures is still required.
- **Generator 2.5.0** (`docs/sessions/2026-11-04-system-update-p0-2-4.md`): no filler RCS
  cause (red DRAFT marker, A32); per-year reasonable cause source with a verbatim
  WinAnsi body (A37/W42); Part V line items are permissive customer drafts
  (`src/lib/partV.ts`) — a missing amount is A38, never $0 (A38, W43–W45).
- **Generator 2.6.0** (`docs/sessions/2026-12-22-owner-loans-part-iv.md`): owner loans go in
  Form 5472 Part IV (17a/b, 31a/b, 22, 36), never the Part V total. Balances live in
  `src/lib/pdf/loanBalances.ts`; an unconfirmed opening balance or repayment is A55, money that may be
  counted twice is A57, and lines 42a/42b need a staff choice (`loanSafeHaven`, A58). All staff only.
