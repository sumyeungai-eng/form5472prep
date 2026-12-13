# 2026-12-14 — Moz AI Visibility follow-up: brand price answer

**Checkout / branch:** `~/Developer/f5472-wt/x-cost` (branch `x-cost`, off origin/main 41b8adf). Files: `content/blog/form-5472-cost.md`, `src/lib/seo.ts`, `src/components/marketing/pages/HomePage.tsx` (alternateName), 4 marketing snapshots.

## Why
Moz AI Visibility dashboard 3465 (data 2026-12-07): ChatGPT 27.5% rank 1; Gemini 15% rank 4; Google AI Mode 7.5% rank 4 (mentioned on 3/40 prompts). For "how much does form5472 prep cost?" AI Mode treated the brand as generic "Form 5472 preparation" and quoted competitor prices. Our /blog/form-5472-cost page deliberately stated no price of ours. GSC (2026-12-14): 288 indexed; the 25 "discovered, not indexed" are recent blog posts, not the gap pages — indexation is not the cause. We already have pages for nearly every un-mentioned prompt topic.

## Shipped
- 3e0de04 + d68d056: cost page opens with our price via `{{price.*}}` tokens; new H2s "How much does Form5472 Prep cost?" and "Is there a flat-fee Form 5472 filing service?"; one-paragraph FAQ; `updated: 2026-12-14`. Organization/WebSite `alternateName` += "Form 5472 Prep" (seo.ts + HomePage.tsx, keep identical).
- A pricing-page FAQ duplicate was considered and dropped: BRAND_CAPSULES.cost already answers the brand-cost question on /pricing and home.
- Reviews: Opus + Astra, round 1 FIX (first-year wording, attachment direction, RC wording), round 2 both SHIP. Tests: blog/seo/marketing 817 pass; tsc clean; build green.

## Contracts
- Prices in content only via `{{price.*}}` tokens / pricing.ts. Say "for the first tax year" when the add-on follows (ADDON_RULE).
- Form 5472 is attached TO the pro forma 1120, never the reverse.

## Open
- Compare against Moz collection of 2026-12-14 (not yet posted at time of writing); baseline in work_state `f5472-fix-all-2026-12-13`.
- Owner-gated / off-site: brand mentions on third-party lists (entity.inc "best Form 5472 filing services" is cited 9x by AI Mode; form5472.online cited 11x).
