# House preparer images (2026-11-30)

Follow-up to the uncommitted My preparer images work in `prep-images`.

- `AppSetting` stores `house_preparer_name_key` and `house_preparer_signature_key`; values are R2 keys. Additive migration: `20261130120000_app_setting`, after the existing migrations.
- `/api/admin/preparer-signature?scope=house&kind=name|signature` supports GET, POST and DELETE for every authenticated admin, including shared-password sessions. Personal scope remains the default.
- House PNGs use the existing full PNG validation and unique `house_preparer_<name|signature>_<timestamp>_<random>.png` keys. Saves and deletes write immutable JSON audit sidecars with `actor` equal to the personal admin ID or `shared`; no filing FK is fabricated.
- The management page presents Mine and House slots. Shared sessions see only House and can save/delete both image kinds.
- Placement loads only personal images for personal logins; only shared sessions offer and preselect House. Pads offer the saved image again after drawing/uploading a replacement.
- Placement requests keep `useSavedPreparerName/Signature: true` for personal images; the explicit value `"house"` resolves the matching AppSetting server-side. Each House placement also sends `useHouseVersion: <key>` from the preview response's `X-Preparer-Image-Version` header. Names, preparer signatures and customer signatures remain separate.

Verification: targeted management, placement, saved-image precedence and API tests; TypeScript; Prisma validation and generation. Dependencies are symlinked to the sibling `mkt-plan` worktree, outside the writable sandbox. Prisma generation therefore used a temporary copy of the schema with only its output path changed, generated into `/private/tmp`; TypeScript checked against that generated client using a temporary config extending the project config. Auto-install was explicitly disabled for the successful generation. The canonical schema has the normal generator configuration.

Migration added but not applied. No packages installed, no commit, no deployment.

## Follow-up fixes on e830cff (2026-11-30)

| Checkout / branch | Owned files |
| --- | --- |
| `prep-images` / current worktree | Placement client + saved-image loader and their tests; placement API and tests; preparer-image API and tests; this note |

- Personal logins never fall back to House during placement. The placement API rejects either House selector with 403 and `House images are for the shared admin login` for a personal admin. Management of House settings remains available to authenticated admins.
- Both preparer filing change-log payloads record the actual image `source`: `house`, `saved`, or `drawn_or_uploaded`. A new upload/drawing still takes precedence over a saved personal selector, and late-loading saved images preserve an already selected upload.
- House and personal save/delete audit sidecars are written before changing the database reference. Audit failures return 500 with the reference unchanged. Personal saves record the real previous key; personal deletes now audit the previous key and reject shared sessions with 403. Replaced/deleted image blobs remain available for the audit trail.
- Verification: `tsc --noEmit --incremental false` passed. Six targeted Vitest files passed (140 tests): placement client, saved-image precedence, placement API, preparer-image API, management client and management page. `git diff --check` passed.
- Local follow-up only; no packages installed, commits, migrations or deployment. All edited files were already touched by `e830cff`. No follow-up decisions remain for these fixes.

## Further follow-up: preview versions, audit outcomes and retention (2026-11-30)

- House previews return the exact blob key as `X-Preparer-Image-Version`. The loader retains it through preselection and reselection, and the client sends `useHouseVersion` on each corresponding name/signature placement. The placement API compares every submitted version to the current AppSetting before reading/stamping the image. A changed, removed or omitted version returns 409: `The house preparer image changed — reload to see the current one`. Matching versions succeed independently for both kinds.
- All House/personal saves and deletes write the immutable intent audit before updating the database reference. A failed intent write returns 500 without changing the reference. A subsequent database failure writes `<auditKey>.failed.json` with the original audit key, `status: "failed"`, a short reason and timestamp, then returns 500. If storage also rejects the failure marker, the failure and original audit key are logged and the response remains 500. DELETE retries use fresh audit keys and retain the original entry's `before` key.
- Blob retention policy: replaced or deleted House and personal image blobs are intentionally kept for the audit trail, along with the immutable intent audits and failure sidecars. Save creates a new image key; delete only clears the database reference. Neither operation deletes old image bytes or audit entries, and no automatic blob cleanup is part of this feature.
- Earlier-round behavior remains covered: House is offered/preselected only during shared-login placement; personal House requests return 403 with `House images are for the shared admin login`; both filing change-log after payloads record `source` (`house`, `saved`, `drawn_or_uploaded`); personal DELETE is audited, shared personal DELETE returns 403, and personal save records the actual previous key.
- Verification: TypeScript passed with `tsc --noEmit --incremental false -p /private/tmp/house-preparer-gik1mf8i/tsconfig.json`, reusing the existing temporary generated Prisma client (the shared dependency client predates AppSetting). The same six targeted Vitest files passed with **155 tests**, including version mismatch/match, audit-write failure, setting/account failure with a failed audit marker, and DELETE retry coverage. `git diff --check` passed.
- Edits remain limited to the nine already modified feature files. Prior uncommitted fixes are preserved. No package installation, commit, migration or deployment.
