# 2026-11-30: two contextual links to taxley.co.uk

## Ownership
| Checkout / branch | Owns |
|---|---|
| `~/Developer/f5472-wt/moz-1104-fix`, `seo/taxley-links` → main | `content/blog/form-5472-uk-residents-us-llc.md`, `content/blog/form-5472-foreign-corporate-owner.md` |

## Shipped
- One plain dofollow link to https://taxley.co.uk (link text "Taxley") on each of two UK-relevant posts:
  - UK residents post: in "What about UK tax on your LLC income?", for readers who also run a UK limited company.
  - Corporate-owner post: after the paragraph about the foreign parent's own registration number.
- Both say a UK limited company files a CT600 with HMRC and accounts with Companies House, separate from the IRS, and that these can be filed online with software such as Taxley.
- `updated: 2026-11-30` on both posts.

**Verified:**
- Two independent reviews (Codex, Opus). Both flagged the first placement after the `---` divider; it was moved into the UK-tax section. The Opus wording tweak was applied.
- vitest src/lib/blog 352/352; build 605/605.

## Contracts (owner decision 2026-11-30)
- Taxley mentions are neutral and factual.
- Never "sister site", "same team" or "our other site". No praise, no "recommend". Nothing implying the two sites are related.
- Only on UK-relevant pages. No sitewide or footer links. At most 2–3 such links.
- Snapfile remains openly ours; this rule is for Taxley only.

## Open
- **Optional (owner):** a new post, "UK limited company with a US LLC: what you file in each country", carrying one more neutral Taxley mention.
- **Separate, urgent (owner):** the GitHub repo `sumyeungai-eng/form5472prep` is public. Recommend making it private (see 2026-11-27 Brave check notes).
