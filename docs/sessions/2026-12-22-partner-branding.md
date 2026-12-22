# 2026-12-22: Partner branding page and own web address (white-label stage 1)

Owner: "can you build all", "like a system the partner can upload their details", "logo name etc", "use claude to build and codex to review". Plan and later stages: `docs/plans/PLAN-partner-full-white-label-20261222.md`.

## Ownership
| Checkout / branch | Files |
|---|---|
| `~/Developer/f5472-wt/auth-next-redirect`, branch `feat/partner-branding`, pushed to `main` | `src/config/partner-hosts.mjs`, `src/lib/partner/{accent,branding,portalHost,portalMetadata}.ts`, `src/app/partner/branding/`, `src/app/partner/PartnerBrandCard.tsx`, `src/app/api/partner/brand/`, `src/app/api/portal/logo/`, `src/app/portal/check/`, `src/app/invite/[token]/`, `src/app/(app)/layout.tsx`, `src/app/(app)/filings/[id]/layout.tsx`, `next.config.mjs`, Tailwind `accent`, `src/components/wizard*` colours, migration `20261222120000_partner_branding` |

## What shipped
- `/partner/branding`: name, logo (PNG, JPG or WebP, 500 KB; checked by content, no SVG), button colour, contact email and phone, own web address, preview.
- A partner's client sees that brand on intake and sign pages: always on a partner host, and on the main site when they came in through an invite link.
- Own web address: `sign.theirfirm.com` or another listed prefix. Used in links only once "Check connection" has read this app's proof back through the address.
- `/api/cron/partner-domains` re-checks every address hourly: it connects new ones and stops using ones that no longer reach us, with a staff alert.
- On a partner host, `/filings/<id>` shows a neutral "nothing to do right now" page, so reopening a finished intake link is not a 404.
- Staff get an email when a partner saves a new address; `/admin/partners` shows it with its status and can remove it.
- The messages sent with every page contained our name in the page source; they no longer do on partner hosts.

## Switching on a partner's address (staff)
1. Vercel, form5472prep project, Settings, Domains: add the address from the email.
2. The partner adds the CNAME. If Vercel asks for an extra TXT record, pass it on.
3. The partner presses "Check connection", or the hourly check picks it up. When they change address, remove the old one from Vercel.

## Contracts
- Host recognition is static and lives only in `src/config/partner-hosts.mjs`, because rewrites and middleware cannot query the database. Never add a prefix we use ourselves (`www`).
- `hostServesPartner()` must guard anything that shows a filing on a partner host.
- Changing or removing an address breaks links already sent on it. The page says so.
- `brandReplyTo` is now also the contact email clients see, and the partner can edit it.
- `accent` is a CSS variable. Light partner colours are darkened to 4.5:1 against white.
- The signing screen (`SignClient.tsx`) keeps its fixed navy: the signing system is hands-off.

## Evidence
- Local run on embedded Postgres: details, logo and address saved; a non-image refused; "Check connection" true for our own proof and false for an address that does not resolve; partner A's link refused on partner B's address with no cookie set; main-site link moves to the connected address.
- `scripts/partner-leak-scan.mjs` on the sign and intake links, partner address and neutral host: no trace of us. Homepage and `/pricing` unchanged.
- Targeted vitest, `tsc --noEmit` and `next build` pass.
- Codex read-only review, four passes; every accepted finding is fixed. The last one (match the address in the staff-removal update) was applied as Codex wrote it and not sent round again. The declined ones were reported to the owner.

## Open
- Owner-gated: a pilot partner; one neutral fallback domain; the go-ahead for stage 2 (branded client emails: a sending domain in Resend) and stage 3 (API, whose first step changes the signing system).
- Follow-ups: add domains through the Vercel API instead of by hand.
- Seen, not changed (signing hands-off): on the sign page, "Review in progress" tells a partner's client "We will email you", which we do not do for them.

## Lane notes
- Local test: recipe in `2026-10-30-partner-white-label-p1.md`. Partner addresses work locally as `sign.<name>.localhost:3011`, set directly in the database (the form refuses localhost).
