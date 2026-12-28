# 2026-12-28: registered company name published

## Ownership
`~/Developer/f5472-wt/ranking-1226`, branch `copy/company-name` -> `main`. Files: `src/lib/seo.ts` (`COMPANY_LEGAL_NAME`, `legalName`), terms, privacy, About, press, `src/lib/llms.ts`, the footer string in `src/i18n/marketing/*.json`, sitemap dates.

## What shipped
The site says Form5472 Prep is operated by Horizon Furness LLC, the name the owner supplied. In the terms, "we", "us" and "our" now mean that company.

## Contracts
The name lives in `COMPANY_LEGAL_NAME`; the footer strings repeat it, and `seo.test.ts` checks both. Change it only on the owner's word. State no registration details that the owner has not confirmed.

## Open
Owner: state of registration, and whether to publish a business address.

## Lane notes
Reviewed read-only before release.
