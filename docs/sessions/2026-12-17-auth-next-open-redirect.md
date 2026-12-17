# 2026-12-17 — magic-link `?next=` open redirect fix

## Ownership
| Checkout / branch | Files |
|---|---|
| `~/Developer/f5472-wt/auth-next-redirect` (fresh GitHub clone, branch `fix/auth-next-redirect`, pushed to `main`) | `src/app/auth/[token]/route.ts`, `src/app/auth/[token]/route.test.ts`, this log |

`~/Documents/Claude work/form5472` was not touched (its git store is corrupt).

## What shipped
- The old check (`startsWith("/") && !startsWith("//")`) accepted `/\evil.com` and dot-segment inputs such as `/..//evil.com`. These did NOT actually leave the site: the redirect is built as `${origin}${safeNext}`, and Next normalises a leading `//`. Another session later called the report a false alarm. The owner chose to keep this as defence in depth (2026-12-17), so the check no longer relies on Next's slash normalisation.
- New private helper `safeNextPath()` in the route. It accepts `next` only when all of these hold:
  - It starts with a single `/`, and its second character is not `/`. This is checked on the raw value and again after one decode.
  - It contains no backslash and no C0/DEL/C1 control characters.
  - It resolves (`new URL(next, env.appUrl)`) to the same origin, and its resolved pathname does not start with `//`. This catches dot-segment tricks such as `/..//evil.com`.
- When those hold, it returns the normalised `pathname + search + hash`. Anything else, including a malformed `%`, falls back to `/dashboard`.
- Tests: accepted `/dashboard`, `/filings/abc/edit` and `/start?utm_source=email&utm_medium=lifecycle` (the query survives normalisation). Rejected:
  - `//evil.com`, `/\evil.com`, `/%5Cevil.com`, `/%2Fevil.com`, `/\t/evil.com`
  - `https://evil.com`, `javascript:alert(1)`, a malformed `%`
  - `/..//evil.com`, `/%2e%2e//evil.com`, `/.//evil.com`, `/a\u0085b`
  - The existing sign and `#ssn` deep-link tests still pass.
- Evidence:
  - `npx vitest run src/app/auth/[token]/route.test.ts`: 30/30 pass. The new cases fail against the old check (verified with stash).
  - `npx tsc --noEmit` is clean.
  - `next build` exits 0 with `MAGIC_LINK_SECRET=x SESSION_SECRET=placeholder…`.
- Reviews: Codex (read-only, stdin) and a fresh Opus deep-reasoner were given the same brief and said SHIP. Their minor points were applied: C1 controls, dot segments, normalised return. Both re-reviewed the final diff.

## Contracts for future editors
- `safeNextPath` must stay unexported. Next route files may only export handlers and config.
- Email senders must keep building `next` as plain in-app paths (with optional query and `#fragment`). A stray literal `%` in `next` falls back to the dashboard.
- The redirect is still built from the request origin (`${origin}${safeNext}`). `env.appUrl` is used only as the base for resolving.
- The signing system (client sign, partner sign links, place-signature, upload-signed) is untouched.

## Open
- Owner-gated: none.
- Follow-up (optional): `src/app/api/client-error/route.ts` uses the same weak `//` check, but only to filter logged paths, not to redirect. It is not exploitable as a redirect.
- Not checked: how Vercel's edge treats a `//` path. The fix no longer relies on it.

## Lane notes
- Codex `exec -s read-only -c model_reasoning_effort=medium -` via stdin worked first try. Its MCP startup noise in the log is harmless.
