# 2026-12-10 — iOS admin app: functional pass ("make it perfect on function")

## Ownership

| Checkout / branch | Files |
|---|---|
| `/Users/sum/dev/form5472prep` on `main` (this Mac) | `ios/**` (whole app), `src/app/api/admin/v1/**`, `src/lib/apns.ts`, `src/lib/admin/{identity,reporting,faxInbox,v1Filing,v1Queue,v1Cursor,websiteQuestionActions,websiteQuestions,reviewQueue}.ts`, `src/lib/{ownerSsnSubmit,inboundFax}.ts`, `src/lib/fax/finalize.ts`, `src/lib/applications/customerSignature.ts`, push calls in `src/app/api/{stripe-webhook,ask,filings/[id]/sign,filings/[id]/messages}/route.ts` and `src/lib/admin/filingActions.ts`, cookie routes `src/app/api/admin/{faxes,questions}/**` + pages `src/app/admin/{faxes,questions,filings}/**` (refactor to shared lib only), this log |

Orchestrated session: two read-only audits, then implementation agents per round (the
GPT-6 Luna/Sol codex lanes were unavailable — the codex login is a ChatGPT account whose
catalogue lacks `gpt-6-*`, and its `gpt-5.6-*` models returned "workspace out of credits" —
so every round ran on Claude agents), independent Fable reviews of each half, fixes, re-verify.

## Why

The app (last touched at `5afb815`, build 7) had fallen behind ~640 web commits, and an audit
found 21 functional defects, two critical: sending a customer message and saving an EIN/ITIN
application both showed an error after the server had already written (the message case led
operators to re-send, so customers got duplicates). Search never ran. Root cause of the
contract bugs: fixtures mirrored what the app expected, not what the routes return.

## What shipped

### Server (`src/`) — additive only; build 7 keeps working
- `POST /api/admin/v1/auth/logout` (bearer only): revokes the device token, nulls the APNs
  token on every row that shares it.
- `GET /api/admin/v1/counters`.
- Applications: PATCH returns the full list row; rows carry `adminNotes`; `type=extension`
  (Form 7004, status + notes only).
- Filings list: hides `adminHidden`/superseded rows by default (as the web list); `hidden=1`
  = archive only (as the web); rows add `tier, paidAt, reviewApprovedAt, inReview`;
  `queue=1` = the web review queue with `queueGroup, dueAt, dueLabel, overdue, showDue,
  notReleased, expressChip` (one page, no cursor).
- Filing detail adds `reviewApprovedAt, inReview, released, pdfAccess, preflight, hasFaxReceipt`;
  `preflight` is built ONLY from persisted columns (never runs pre-flight in a GET).
  PDF route `kind=receipt`.
- Dashboard: `filingsByStatus` excludes superseded rows and archived DRAFTs only (so it adds
  up with orders/revenue); needs-attention hides every archived row; `applicationQueue.extension`.
- v1 questions inbox (list/detail/state/reply) and received-faxes inbox (list/detail/
  read-archive-note-link/link-search/pdf). Question reply emails a member of the public:
  idempotency key + real admin identity required, never re-sent on replay.
- Push (`src/lib/apns.ts`): 2.5 s per request inside a 3 s bounded wait, parallel sends,
  dedupe per (token, environment), 410 clears the token everywhere, payload routing keys
  (`kind, filingId, applicationType, applicationId, faxId, questionId`), new staff alerts:
  client signed, application signed, owner SSN submitted, customer message, website question.

### iOS (`ios/`)
Round 1 (correctness), round 2 (push lifecycle + deep links, Face ID/passcode lock, privacy
cover, ephemeral URLSession, PDF share, Review & release / pre-flight / signing reminder /
SSN request, Form 7004 tab, counters), round 3 (Inbox tab: questions with reply, received
faxes with note/link/PDF; review-queue mode; fax receipt; Settings moved to the account
menu), then the final-review fixes. See the commit messages for detail.

## Contracts a future editor must respect
- **v1 is additive.** The installed app decodes every status/kind/type as a plain string and
  treats cursors as opaque; never change a key's type or nullability.
- **Received-fax PDF privacy gate** (`faxPdfIsWebAdminOnly`, `src/lib/admin/faxInbox.ts`):
  web-only when linked to a filing with an owner SSN on file, or to an EIN application with
  a `responsiblePartyTin`. The v1 PATCH refuses `link` on a web-only fax (403
  `web_admin_only`) so the phone cannot lift the gate; the cookie route can still relink.
- **Pushes on customer routes** must stay bounded (`sendAdminPushBestEffort`) and never carry
  SSN digits, message/question text or a sender email.
- **App fixtures must mirror the real routes**; every `APIClient` method has a contract test
  whose JSON literal is derived from the route file named in its comment.
- **Logout nulls the APNs token on every row sharing it**, so the app must re-register after
  every sign-in (it does).

## Verification
- Server: `tsc` clean; `vitest` 5,693 passed / 1 skipped; `next build` exit 0 (local build
  needs dummy `SESSION_SECRET` + `MAGIC_LINK_SECRET`, an existing requirement).
- Production (deploy of `82f36fa`, live after ~7 min): `/api/admin/v1/{counters,questions,faxes}`
  → 401, `auth/logout` → 405 on GET; REPO-STATE markers: ein checkout 400, EIN form 1,
  penalty calculator 200.
- iOS: `swift test` 233 tests / 33 suites pass; simulator build clean; sample-data screens
  checked (dashboard counters + Inbox badge, questions list/detail, faxes list, review queue);
  cold-launch app lock confirmed; notification prompt on first launch confirmed.
- TestFlight: **1.2 (8)** archived and uploaded 2026-12-10 21:38 ("Upload succeeded").
  A development build of the round-2 code was also installed directly on the owner's
  iPhone earlier the same evening.

## Still open
- **Owner decision:** received faxes that are NOT linked to anything (and ITIN-linked ones)
  open on the phone. Linked-to-SSN-filing and linked-to-EIN-with-TIN faxes are web-only.
  Default left as is; say if unlinked faxes should be web-only too.
- **Needs testing on the real phone** (cannot be exercised in the simulator): push delivery
  and taps (cold start, before unlock), the APNs environment on TestFlight, Face ID once-per-lock
  behaviour, no content flash on return, the keychain move on an existing install, PDF share
  sheet, badge clearing, an actual question-reply email.
- Codex lanes: the codex login on this Mac cannot run `gpt-6-*` and was out of credits for
  `gpt-5.6-*`; run `/fable-advisor:setup` (and top up) before relying on them.
- Unchanged from before: plaintext `PlaidConnection.accessToken`; shared-password web login.

## Lane notes
- Two other sessions were using the booted simulators; do not drive a simulator whose
  front app is not this one.
- Commits: `1a4ef92`, `121dff6` (round 1), `606b625`, `944d501` (round 2), `82f36fa`
  (server review fixes), then the round-3 app commit and the 1.2 (8) bump with this log.
