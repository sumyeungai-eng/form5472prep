# 2026-12-28: Terms section 1 says "done-for-you service"

## Ownership
`~/Developer/f5472-wt/ranking-1226`, branch `copy/terms-done-for-you` -> `main`: `src/app/(marketing)/terms/page.tsx`, the `/terms` date in `src/app/sitemap.ts`.

## What shipped
The first sentence of the terms called the service a "self-service tool", which contradicted the rest of the site. The owner approved the replacement on 28 December. No other term changed.

## Contracts
Describe the service as done-for-you everywhere. Changes to the terms need the owner's approval.

## Open
One pre-existing wording question for the owner: the refund answer in `src/lib/faq.ts` and Terms section 6 describe the cutoff differently. Not changed here.

## Lane notes
One wording change, reviewed read-only. The next sentence now says "you" instead of "the user" to match. After pulling the partner release, run `npx prisma generate` before `tsc`.
