# Partner full white-label: staged plan (2026-12-22)

Owner request (22 Dec 2026): "can you build all", "like a system the partner can upload their details", "logo name etc", "use claude to build and codex to review". Each stage ships on its own once tests, `tsc`, the build and a Codex review pass.

## Stage 1: Branding page and the partner's own web address
- **`/partner/branding`**: the partner sets the client-facing name, logo (PNG, JPG or WebP, 500 KB at most; no SVG), brand colour, contact email, contact phone and web address, with a preview.
- **Client pages**: a partner's client sees the partner's logo or name, colour and contact line instead of our header, on every host.
- **Web address**: `sign.theirfirm.com`, or another prefix from `src/config/partner-hosts.mjs`. The fixed prefix list lets routing and middleware recognise a partner host without a database lookup, and it can never match `www.form5472prep.com`.
  - The partner adds a CNAME. We add the domain to the Vercel project by hand for now. "Check connection" then proves the address reaches this app.
  - Links use the address only once it is verified. Until then they use the neutral domain if one is set, otherwise the main site.
  - An address opens only its own partner's filings.
- Signing itself does not change.

## Stage 2: branded emails to clients (opt-in per partner)
Off by default, so "we never email your clients" stays true unless the partner turns it on.
Built 2026-12-22 (`docs/sessions/2026-12-22-partner-client-emails.md`): partner-pressed intake and sign link emails.
**Owner-gated:** a neutral sending domain verified in Resend, then `PARTNER_MAIL_FROM` in Vercel.

## Stage 3: partner API
Follow `docs/reviews/2026-11-30-partner-api-plan.md` in its revised order: signing safety, keys and core endpoints, shared fulfilment, card on file, webhooks, then export, Form 7004 and docs.
**Owner-gated:** signing safety changes the signing system, which stays hands-off until the owner says yes to that specific change.

## Owner-gated throughout
- Attorney-approved section 7216 consent form.
- One neutral domain as the fallback for partners who cannot edit DNS.
