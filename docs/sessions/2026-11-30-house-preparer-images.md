# House preparer images (2026-11-30)

Follow-up to the uncommitted My preparer images work in `prep-images`.

- `AppSetting` stores `house_preparer_name_key` and `house_preparer_signature_key`; values are R2 keys. Additive migration: `20261130120000_app_setting`, after the existing migrations.
- `/api/admin/preparer-signature?scope=house&kind=name|signature` supports GET, POST and DELETE for every authenticated admin, including shared-password sessions. Personal scope remains the default.
- House PNGs use the existing full PNG validation and unique `house_preparer_<name|signature>_<timestamp>_<random>.png` keys. Saves and deletes write immutable JSON audit sidecars with `actor` equal to the personal admin ID or `shared`; no filing FK is fabricated.
- The management page presents Mine and House slots. Shared sessions see only House and can save/delete both image kinds.
- Placement prefers each personal image independently, falling back to the matching house image. Shared sessions preselect House. Pads offer the saved image again after drawing/uploading a replacement.
- Placement requests keep `useSavedPreparerName/Signature: true` for personal images; the explicit value `"house"` resolves the matching AppSetting server-side. Names, preparer signatures and customer signatures remain separate.

Verification: targeted management, placement, saved-image precedence and API tests; TypeScript; Prisma validation and generation. Dependencies are symlinked to the sibling `mkt-plan` worktree, outside the writable sandbox. Prisma generation therefore used a temporary copy of the schema with only its output path changed, generated into `/private/tmp`; TypeScript checked against that generated client using a temporary config extending the project config. Auto-install was explicitly disabled for the successful generation. The canonical schema has the normal generator configuration.

Migration added but not applied. No packages installed, no commit, no deployment.
