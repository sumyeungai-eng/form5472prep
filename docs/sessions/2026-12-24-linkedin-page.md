# 2026-12-24: LinkedIn page linked to the business record

**Status: ships in the commit that adds this file.**

## Ownership
Files changed: `src/lib/seo.ts`, `src/lib/seo.test.ts`, four marketing snapshots (home, penalty, pricing, services), `docs/COWORK-UPDATES.md`, this log.

## What was done
- The LinkedIn page https://www.linkedin.com/company/form5472-prep/ is live and is ours.
- `ORG_SAME_AS` now lists it next to Trustpilot, so search and answer engines can connect the page to the site.

## Contracts
- `ORG_SAME_AS` holds only profiles we control that load publicly. If the LinkedIn address changes, change `LINKEDIN_PAGE_URL`.

## Open
Nothing in the code.

## Lanes
Claude wrote the change; one read-only Codex review.
