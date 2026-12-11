# Wave 1 lane A privacy fix round

| Checkout and branch | Files owned in this round |
|---|---|
| `f5472-wt/w1-privacy` on `fix/w1-privacy` | Filing status and document surfaces, partner list, customer filing serialization and chat, Telegram and client-error alerts, localized fax copy, and corresponding tests |

The changes are in the local worktree for review. There is no commit, deployment, or live verification.

- Customer-facing code treats submitted and failed faxes as in progress. Filing API responses and browser props use `FAXED` for both to preserve the existing status format. Only confirmed delivery enables the filed-document links. The partner Faxed filter and IRS count include both internal states.
- Staff read the stored status through their own paths. Customer serialization drops the provider's `faxStatus` and chat receives only the public delivery state.
- Telegram error alerts include a server pathname, a reference when supplied, and structured Plaid item or filing IDs. The browser error route uses the fixed `client-error` reference, deduplicated for one hour per instance. Tax years remain available to signing alerts.
- The signing system, Stripe webhook flow, fax transitions, and schema are outside this lane. Preserve the release gate and the permissive checkout path.

The requested Vitest run finished with 196 files and 4,898 tests passed, with one file and one test skipped. TypeScript and `git diff --check` passed. The deliberately bad-data partner checkout reached the mocked Stripe session creation call. The portal-smoke route tests passed in the focused run.

The next review can use the uncommitted worktree as the source of truth.
