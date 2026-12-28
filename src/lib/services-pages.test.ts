import { describe, expect, it } from "vitest";
import {
  EIN_ITIN_LINKS,
  FORMATION_PROVIDER_SLUGS,
  SERVICES_HUB,
  SERVICE_PAGES,
  getServicePage,
  serviceHowTo,
  serviceHubCategories,
  servicePlainBody,
  serviceSitemapEntries,
  toPlainText,
} from "./services-pages";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { LANDING_PAGES, getLandingPage } from "./landing-pages";
import { TIERS, MULTI_YEAR_ADDON_CENTS, PARTNER_DISCOUNT_PER_ITEM_CENTS, partnerTotalPriceCents, STANDARD_TURNAROUND, EXPRESS_TURNAROUND, EXPRESS_PROMISE } from "./pricing";
import { formatPrice } from "./utils";
import { PENALTY_NOTICE_SERVICE_SCOPE } from "./faq";

// The compact-keywords on-page checklist (playbook §6), asserted per service
// template. The 2026-12-26 ownership amendment assigns broad filing-service
// and preparation-service buying queries to the homepage without rewriting
// these protected templates or removing their existing keyword checks.
// Keyword spelling is matched as typed (lower-cased, whitespace-normalised).

// Every top-level marketing route (directories under src/app/(marketing)) plus
// the [seoSlug] landing pages.
const KNOWN_TOP_LEVEL_ROUTES = new Set([
  ...readdirSync(path.join(__dirname, "../app/(marketing)"), { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("[") && !d.name.startsWith("("))
    .map((d) => d.name),
  ...LANDING_PAGES.filter((p) => !p.noindex).map((p) => p.slug),
]);
const STOPWORDS = new Set(["for", "a", "the", "of", "to", "with"]);
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const words = (s: string) =>
  toPlainText(s)
    .toLowerCase()
    .split(/[^a-z0-9§$.,]+/)
    .map((w) => w.replace(/[.,]+$/g, "").replace(/^[.,]+/g, ""))
    .filter(Boolean);
// The four short audience pages (docs/seo/audience-keywords-2026-10-05.md):
// 400–800 words instead of 800–1,300.
const AUDIENCE_PAGES = new Set([
  "hire-someone-to-file-form-5472",
  "form-5472-preparer",
  "form-5472-for-accountants",
  "form-5472-for-bookkeepers",
]);
const PARTNER_PRICE_DETAILS = {
  "white-label-form-5472-filing": "How much does white label Form 5472 filing cost?",
  "form-5472-for-accountants": "What does each client filing cost?",
  "form-5472-for-bookkeepers": "Should you refer the owner or open a partner account?",
};
const PARTNER_PRICE_PAGES = new Set(Object.keys(PARTNER_PRICE_DETAILS));
// One H2 per page that had no answer to its buyer question (2026-12-22).
const BUYER_QUESTIONS: Record<string, string> = {
  "form-5472-filing-service": "What is the best service to file Form 5472 for a foreign-owned LLC?",
  "late-form-5472-filing-service": "How do I file Form 5472 late for past years?",
  "foreign-owned-llc-tax-filing-service": "Which companies help foreign founders with US LLC tax compliance?",
  "hire-someone-to-file-form-5472": "Who can I hire to file Form 5472 for my LLC?",
  "form-5472-for-accountants": "Do accountants file Form 5472?",
  "form-5472-for-bookkeepers": "Can my bookkeeper file Form 5472 for my LLC?",
};
const wordCount = (s: string) => s.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length;

function firstSentence(markup: string): string {
  const plain = toPlainText(markup).split(/\n\s*\n/)[0];
  return plain.split(/(?<=[.!?])\s+/)[0];
}

// Answer-engine contract: the first block under each H2 is a standalone answer
// ("capsule"): a prose paragraph, 12-60 words, that is not a list, does not end
// on a colon and does not point elsewhere ("This ...", "Here ...", "Below ...").
const plain = (s: string) => s.replace(/\[([^\]]+)\]\((\/[^)\s]*)\)/g, "$1").replace(/\*\*/g, "");
const firstBlock = (body: string) => body.split(/\n\s*\n/)[0].trim();
const LIST_START = /^(?:[-•–]|\d+\.)\s/;
const POINTER_START = /^(this|these|here|below|everything below|have these)\b/i;

function indexOfPhrase(haystack: string[], needle: string[]): number {
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

describe("services pages: on-page rules", () => {
  it("has the 8 keyword-sheet pages plus the 4 audience pages", () => {
    expect(SERVICE_PAGES.map((p) => p.slug).sort()).toEqual(
      [
        "form-5472-filing-for-dormant-llc",
        "final-form-5472-for-dissolved-llc",
        "foreign-owned-llc-tax-filing-service",
        "form-5472-fax-filing-service",
        "form-5472-filing-service",
        "late-form-5472-filing-service",
        "pro-forma-1120-filing-service",
        "white-label-form-5472-filing",
        "hire-someone-to-file-form-5472",
        "form-5472-preparer",
        "form-5472-for-accountants",
        "form-5472-for-bookkeepers",
      ].sort(),
    );
  });

  it("hero images are unique per page", () => {
    const srcs = SERVICE_PAGES.map((p) => p.heroImage.src);
    expect(new Set(srcs).size).toBe(srcs.length);
  });

  for (const page of SERVICE_PAGES) {
    describe(page.slug, () => {
      const kw = norm(page.keyword);

      it("URL contains the keyword's words", () => {
        const slugWords = page.slug.split("-");
        for (const w of kw.split(" ").filter((w) => !STOPWORDS.has(w))) expect(slugWords).toContain(w);
      });

      it("has a hero image: file exists, name carries the slug, alt carries the keyword", () => {
        const { src, alt } = page.heroImage;
        expect(src.startsWith("/services/")).toBe(true);
        const file = path.join(__dirname, "../../public", src);
        expect(existsSync(file)).toBe(true);
        expect(statSync(file).size).toBeLessThan(120 * 1024);
        expect(path.basename(src)).toMatch(new RegExp(`^services_${page.slug}_[a-z0-9-]+\\.webp$`));
        expect(norm(alt)).toContain(kw);
        expect(alt.length).toBeLessThanOrEqual(125);
      });

      it("title starts with the keyword and is ≤60 chars", () => {
        expect(norm(page.title).startsWith(kw)).toBe(true);
        expect(page.title.length).toBeLessThanOrEqual(60);
      });

      it("meta description starts with the keyword and is ≤160 chars", () => {
        expect(norm(page.metaDescription).startsWith(kw)).toBe(true);
        expect(page.metaDescription.length).toBeLessThanOrEqual(160);
        expect(page.longDescription.length).toBeGreaterThan(page.metaDescription.length);
        if (AUDIENCE_PAGES.has(page.slug)) {
          expect(page.metaDescription.length).toBeGreaterThanOrEqual(120);
          expect(page.metaDescription.length).toBeLessThanOrEqual(155);
        }
      });

      it("H1 contains the keyword in exact word order", () => {
        expect(indexOfPhrase(words(page.h1), kw.split(" "))).toBeGreaterThanOrEqual(0);
      });

      it("keyword starts within the first 6 words of the first sentence", () => {
        const idx = indexOfPhrase(words(firstSentence(page.intro)), kw.split(" "));
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(6);
      });

      it("keyword appears in at least one H2", () => {
        expect(page.sections.some((s) => indexOfPhrase(words(s.heading), kw.split(" ")) >= 0)).toBe(true);
      });

      it("opens with a bold direct answer and has a CTA", () => {
        expect(page.intro).toMatch(/\*\*[^*]{40,}\*\*/);
        expect(page.cta.href).toMatch(page.category === "partners" ? /^\/partners/ : /^\/start\?src=/);
      });

      it("every section H2 is a question that ends in '?'", () => {
        for (const s of page.sections) expect(s.heading, s.heading).toMatch(/\?$/);
        for (const f of page.faqs) expect(f.q, f.q).toMatch(/\?$/);
      });

      it("every section opens with a standalone answer of 12-60 words", () => {
        for (const s of page.sections) {
          const first = firstBlock(s.body);
          expect(first, `${s.heading}: opens with a list`).not.toMatch(LIST_START);
          expect(first, `${s.heading}: ends on a colon`).not.toMatch(/:\s*$/);
          expect(first, `${s.heading}: opens with a pointer`).not.toMatch(POINTER_START);
          const n = wordCount(plain(first));
          expect(n, `${s.heading}: ${n} words`).toBeGreaterThanOrEqual(12);
          expect(n, `${s.heading}: ${n} words`).toBeLessThanOrEqual(60);
        }
      });

      // AI answers quoted our capsules without naming us (audit 2026-10-15 §5):
      // the bold direct answer names the brand once, and no capsule stuffs it.
      it("names the brand once in the bold answer and at most once per capsule", () => {
        const brand = (t: string) => (t.match(/Form5472 Prep/g) ?? []).length;
        expect(brand(page.intro.match(/\*\*([^*]+)\*\*/)?.[1] ?? "")).toBe(1);
        for (const s of page.sections) expect(brand(firstBlock(s.body)), s.heading).toBeLessThanOrEqual(1);
        for (const f of page.faqs) expect(brand(f.a), f.q).toBeLessThanOrEqual(1);
      });

      // Plan 2026-10-30 P0-4: the exact site wording, in the visible body.
      it("states the review by a tax accountant who holds an IRS PTIN", () => {
        expect(servicePlainBody(page)).toContain("tax accountant who holds an IRS PTIN");
      });

      // Plan 2026-10-30 P1-1: Moz grades descriptions under 120 chars as short.
      it("meta description is at least 120 chars", () => {
        expect(page.metaDescription.length).toBeGreaterThanOrEqual(120);
      });

      // Plan 2026-10-30 P0-5: partner filings are white-label for every partner
      // (src/lib/partner/clientMail.ts): we never email a partner's clients, so
      // no page may describe the retired on-request branded-email option.
      it("does not describe the retired branded client-email option", () => {
        const text = [page.metaDescription, page.longDescription, page.shortBlurb, servicePlainBody(page)].join(" ");
        expect(text).not.toMatch(/white-label delivery|branded (client )?emails?|under (your|the partner's) brand name|reply-to address/i);
      });

      it("has a 'what it is not / nobody can promise' section", () => {
        expect(page.sections.some((s) => /\bnot\b|nobody|cannot/i.test(s.heading))).toBe(true);
      });

      it("has 4 concise FAQs, allowing 60 words for the owner-confirmed follow-up scope", () => {
        expect(page.faqs).toHaveLength(4);
        for (const f of page.faqs) {
          expect(wordCount(toPlainText(f.a))).toBeLessThanOrEqual(f.a === PENALTY_NOTICE_SERVICE_SCOPE ? 60 : 50);
        }
      });

      it("links to at least 4 related pages, none to itself", () => {
        expect(page.related.length).toBeGreaterThanOrEqual(4);
        expect(page.related.map((r) => r.href)).not.toContain(`/services/${page.slug}`);
        expect(new Set(page.related.map((r) => r.href)).size).toBe(page.related.length);
      });

      const [minWords, maxWords] = AUDIENCE_PAGES.has(page.slug) ? [400, 800] : [800, 1300];
      // Add-only specialist scope section: allow its heading plus the same
      // 60-word capsule maximum. Every other page keeps its original cap.
      const specialistAllowance = page.slug === "form-5472-preparer"
        ? wordCount("Do I need a Form 5472 specialist or expert?") + 60
        : 0;
      // Six pages gained one buyer-question section of up to 90 words plus its
      // heading (2026-12-22), so their cap is 100 words higher.
      const buyerQuestionAllowance = BUYER_QUESTIONS[page.slug] ? 100 : 0;
      // +100 on the caps (2026-11-16) for the opening paragraph.
      it(`body is ${minWords}–${maxWords + specialistAllowance + buyerQuestionAllowance} words`, () => {
        const n = wordCount(servicePlainBody(page));
        expect(n).toBeGreaterThanOrEqual(minWords);
        expect(n).toBeLessThanOrEqual(maxWords + specialistAllowance + buyerQuestionAllowance);
        if (specialistAllowance) {
          const existingSections = page.sections.filter((s) => s.heading !== "Do I need a Form 5472 specialist or expert?");
          expect(wordCount(servicePlainBody({ ...page, sections: existingSections }))).toBeLessThanOrEqual(maxWords);
        }
      });

      it("follows the copy rules", () => {
        let text = [page.title, page.metaDescription, page.longDescription, page.h1, servicePlainBody(page)].join(" ");
        // "CPA firms" is allowed only as an audience word on the accountants page.
        if (page.slug === "form-5472-for-accountants") text = text.replace(/\bCPA firms\b/g, "");
        // The explicit scope disclaimer is allowed; professional-status claims are not.
        text = text.replace(/\bnot a CPA firm\b/g, "");
        // "best" may appear only in the flagship's question heading, never in an answer.
        if (page.slug === "form-5472-filing-service") {
          text = text.replace(`\n\n${BUYER_QUESTIONS[page.slug]}\n\n`, "\n\n");
        }
        expect(text).not.toMatch(/\bCPA\b/);
        expect(text).not.toMatch(/licensed|IRS[- ]approved|guarantee|best\b|leading\b|enrolled agent|US-based|#1\b/i);
        // We never sign for the client.
        expect(text).not.toMatch(/\bwe sign\b|\bwe will sign\b|sign on your behalf/i);
      });

      it("quotes only the prices in pricing.ts", () => {
        const allowed = new Set(
          [
            TIERS.standard.priceCents,
            TIERS.express.priceCents,
            MULTI_YEAR_ADDON_CENTS,
            TIERS.standard.priceCents + MULTI_YEAR_ADDON_CENTS,
            TIERS.standard.priceCents + 2 * MULTI_YEAR_ADDON_CENTS,
            ...(PARTNER_PRICE_PAGES.has(page.slug) ? [
              partnerTotalPriceCents("standard", 1),
              partnerTotalPriceCents("express", 1),
              MULTI_YEAR_ADDON_CENTS - PARTNER_DISCOUNT_PER_ITEM_CENTS,
            ] : []),
          ].map(formatPrice),
        );
        // $25,000 (§6038A(d)) and $20,000,000 (§1.6038A-4(b)(2)(ii)) are statutory, not prices.
        const prices = (servicePlainBody(page).match(/\$\d{1,3}(?:,\d{3})*/g) ?? []).filter(
          (p) => p !== "$25,000" && p !== "$20,000,000",
        );
        for (const p of prices) expect(allowed).toContain(p);
      });

      // Every page states both applicable plans' prices and
      // turnarounds so an answer engine can quote them from this page alone.
      it("states the Standard and Express prices and turnarounds", () => {
        const body = servicePlainBody(page);
        expect(body).toContain(formatPrice(PARTNER_PRICE_PAGES.has(page.slug) ? partnerTotalPriceCents("standard", 1) : TIERS.standard.priceCents));
        expect(body).toContain(formatPrice(PARTNER_PRICE_PAGES.has(page.slug) ? partnerTotalPriceCents("express", 1) : TIERS.express.priceCents));
        expect(body).toContain(STANDARD_TURNAROUND);
        expect(body).toContain(EXPRESS_TURNAROUND);
        // Once, in the price section. On the white-label page the partner's client checks and signs.
        const promise = EXPRESS_PROMISE.toLowerCase();
        expect(body.split(page.slug === "white-label-form-5472-filing" ? promise.replace("for you", "for your client") : promise)).toHaveLength(2);
      });

      if (PARTNER_PRICE_PAGES.has(page.slug)) {
        it("labels partner prices in the opening and in the pricing details", () => {
          const heading = PARTNER_PRICE_DETAILS[page.slug as keyof typeof PARTNER_PRICE_DETAILS];
          const priceCopy = page.faqs.find((faq) => faq.q === heading)?.a
            ?? page.sections.find((section) => section.heading === heading)!.body;
          const opening = firstBlock(page.intro);
          // Each price must sit next to its own tier, so swapped tiers fail.
          for (const copy of [opening, priceCopy]) {
            expect(copy).toMatch(/\bpartners?\b/i);
            expect(copy).toMatch(new RegExp(`\\${formatPrice(partnerTotalPriceCents("standard", 1))} (?:for (?:a )?|on )Standard\\b`));
            expect(copy).toMatch(new RegExp(`\\${formatPrice(partnerTotalPriceCents("express", 1))} (?:for |on )Express\\b`));
          }
          if (page.slug !== "white-label-form-5472-filing") {
            expect(priceCopy).toContain("[retail prices](/pricing)");
          }
          expect(priceCopy).toContain(formatPrice(MULTI_YEAR_ADDON_CENTS - PARTNER_DISCOUNT_PER_ITEM_CENTS));
          expect(servicePlainBody(page)).not.toMatch(/volume pricing|same (per filing )?as direct/i);
        });
      }

      it("shows the IRS Ogden mailing address only in its current form", () => {
        const text = servicePlainBody(page);
        expect(text).not.toMatch(/6273/);
        if (/1973 Rulon White/.test(text)) {
          expect(text).toContain("Internal Revenue Service, 1973 Rulon White Blvd, M/S 6112, Attn: PIN Unit, Ogden, UT 84201");
        }
      });

      it("links out to at least 2 distinct official IRS pages", () => {
        const urls = page.irsSources.map((s) => s.url);
        expect(new Set(urls).size).toBe(urls.length);
        expect(urls.length).toBeGreaterThanOrEqual(2);
        for (const s of page.irsSources) {
          expect(s.url, s.label).toMatch(/^https:\/\/www\.irs\.gov\/[a-z0-9\-/_.]+$/);
          expect(s.label.length).toBeGreaterThan(10);
          expect(s.blurb.length).toBeGreaterThan(20);
        }
        // Copy rules apply to the outbound-link copy too.
        const copy = page.irsSources.map((s) => `${s.label} ${s.blurb}`).join(" ");
        expect(copy).not.toMatch(/\bCPA\b|licensed|IRS[- ]approved|guarantee/i);
      });

      it("HowTo steps come only from a real numbered list on the page", () => {
        const howTo = serviceHowTo(page);
        const hasList = page.sections.some((s) => /^\s*1\.\s/m.test(s.body));
        expect(howTo !== null).toBe(hasList);
        if (!howTo) return;
        expect(page.sections.map((s) => s.heading)).toContain(howTo.heading);
        expect(howTo.steps.length).toBeGreaterThanOrEqual(2);
        for (const step of howTo.steps) {
          expect(step.name.length).toBeGreaterThan(0);
          expect(step.text).not.toMatch(/\*\*/);
        }
      });

      it("internal links point at known routes", () => {
        const hrefs: string[] = [];
        const all = [page.intro, ...page.sections.map((s) => s.body), ...page.faqs.map((f) => f.a)].join("\n");
        for (const m of Array.from(all.matchAll(/\]\((\/[^)\s]+)\)/g))) hrefs.push(m[1]);
        for (const r of page.related) hrefs.push(r.href);
        for (const href of hrefs) {
          const path = href.split(/[?#]/)[0];
          if (path.startsWith("/services/")) {
            expect(SERVICE_PAGES.map((p) => `/services/${p.slug}`)).toContain(path);
          } else {
            expect(KNOWN_TOP_LEVEL_ROUTES.has(path.slice(1)), href).toBe(true);
          }
        }
      });
    });
  }

  it("openings are 40-60 words, name Form5472 Prep once and share no sentence", () => {
    const seen = new Map<string, string>();
    for (const page of SERVICE_PAGES) {
      const opening = toPlainText(firstBlock(page.intro));
      expect(wordCount(opening), page.slug).toBeGreaterThanOrEqual(40);
      expect(wordCount(opening), page.slug).toBeLessThanOrEqual(60);
      expect(opening.match(/Form5472 Prep/g), page.slug).toHaveLength(1);
      const sentences = opening.split(/(?<=[.!?])\s+/);
      expect(sentences.length, page.slug).toBeGreaterThanOrEqual(2);
      expect(sentences.length, page.slug).toBeLessThanOrEqual(3);
      for (const sentence of sentences.map(norm)) {
        expect(seen.get(sentence), `${page.slug}: ${sentence}`).toBeUndefined();
        seen.set(sentence, page.slug);
      }
    }
  });

  it.each(Object.entries(BUYER_QUESTIONS))("%s answers its buyer question once, in at most 90 words", (slug, heading) => {
    const matches = getServicePage(slug)!.sections.filter((s) => s.heading === heading);
    expect(matches).toHaveLength(1);
    expect(wordCount(toPlainText(matches[0].body))).toBeLessThanOrEqual(90);
  });

  it.each(SERVICE_PAGES)("$slug states the scope limits and that there is no subscription", (page) => {
    const body = servicePlainBody(page);
    for (const fact of [/not a CPA firm/, /tax advice/i, /planning|plan (your|their) taxes/, /IRS representation|before the IRS/, /subscription/, /foreign-owned (US )?single-member LLC/, /pro forma 1120/]) {
      expect(body, String(fact)).toMatch(fact);
    }
  });

  it("titles and meta descriptions are unique", () => {
    expect(new Set(SERVICE_PAGES.map((p) => p.title)).size).toBe(SERVICE_PAGES.length);
    expect(new Set(SERVICE_PAGES.map((p) => p.metaDescription)).size).toBe(SERVICE_PAGES.length);
  });
});

describe("services pages: specialist scope and reading links", () => {
  it("adds one specialist section with a 40-60 word answer and the required scope", () => {
    const page = getServicePage("form-5472-preparer")!;
    const matches = page.sections.filter((s) => s.heading === "Do I need a Form 5472 specialist or expert?");
    expect(matches).toHaveLength(1);
    const answer = toPlainText(firstBlock(matches[0].body));
    expect(wordCount(answer)).toBeGreaterThanOrEqual(40);
    expect(wordCount(answer)).toBeLessThanOrEqual(60);
    expect(answer).toContain("A specialist prepares both Form 5472 and the pro forma 1120 from your facts.");
    expect(answer).toContain("a tax accountant who holds an IRS PTIN reviews them");
    expect(answer).toContain("you check and sign online, then we fax them");
    expect(answer).toContain("no tax advice, no IRS representation, and are not a CPA firm");
    expect(matches[0].body).toContain("[Form 5472 instructions](/form-5472-instructions)");
    expect(matches[0].body).toContain("[Form 5472 example](/form-5472-example)");
    expect(page.faqs).toHaveLength(4);
  });

  it.each([
    ["form-5472-filing-service", "form-5472-fax-filing-service", "Form 5472 fax filing service"],
    ["form-5472-fax-filing-service", "form-5472-filing-service", "Form 5472 filing service"],
  ])("%s links to its sibling and guides after the capsule", (slug, sibling, anchor) => {
    const page = getServicePage(slug)!;
    for (const link of [
      `[${anchor}](/services/${sibling})`,
      "[Form 5472 instructions](/form-5472-instructions)",
      "[Form 5472 example](/form-5472-example)",
    ]) {
      const section = page.sections.find((s) => s.body.includes(link));
      expect(section, link).toBeDefined();
      expect(firstBlock(section!.body)).not.toContain(link);
      expect(section!.body.split(/\n\s*\n/).at(-1)).toContain(link);
    }
  });
});

describe("services hub", () => {
  it("opens with a capsule that states both prices, at most 60 words", () => {
    expect(SERVICES_HUB.intro).toContain(formatPrice(TIERS.standard.priceCents));
    expect(SERVICES_HUB.intro).toContain(formatPrice(TIERS.express.priceCents));
    expect(wordCount(SERVICES_HUB.intro)).toBeLessThanOrEqual(60);
  });

  it("category H2s are questions and each opens with a standalone answer", () => {
    for (const c of serviceHubCategories()) {
      expect(c.heading, c.heading).toMatch(/\?$/);
      expect(c.description, c.heading).not.toMatch(POINTER_START);
      expect(wordCount(c.description), c.heading).toBeLessThanOrEqual(60);
    }
  });

  it("title and meta fit", () => {
    expect(SERVICES_HUB.title.length).toBeLessThanOrEqual(60);
    expect(SERVICES_HUB.metaDescription.length).toBeLessThanOrEqual(160);
    expect(norm(SERVICES_HUB.metaDescription).startsWith(norm(SERVICES_HUB.h1))).toBe(true);
  });

  it("links every service page once, with the child's H1 as anchor", () => {
    const links = serviceHubCategories().flatMap((c) => c.links);
    expect(links).toHaveLength(SERVICE_PAGES.length);
    for (const p of SERVICE_PAGES) {
      expect(links).toContainEqual(expect.objectContaining({ href: `/services/${p.slug}`, label: p.h1 }));
    }
  });

  it("formation-provider pages and EIN/ITIN targets exist and are indexable", () => {
    for (const slug of FORMATION_PROVIDER_SLUGS) {
      const lp = getLandingPage(slug);
      expect(lp, slug).not.toBeNull();
      expect(lp?.noindex).toBeFalsy();
    }
    expect(EIN_ITIN_LINKS.map((l) => l.href)).toEqual(["/ein", "/itin", "/form-7004-extension"]);
  });

  it("sitemap rows cover the hub and every page", () => {
    const rows = serviceSitemapEntries("https://www.example.com", new Date(0));
    expect(rows).toHaveLength(SERVICE_PAGES.length + 1);
    expect(rows[0].url).toBe("https://www.example.com/services");
  });

  it("pages carry their own sitemap date; the hub takes the newest", () => {
    const base = new Date("2026-10-01T00:00:00Z");
    const rows = serviceSitemapEntries("https://www.example.com", base);
    const at = (slug: string) => rows.find((r) => r.url.endsWith(`/services/${slug}`))?.lastModified.toISOString();
    // Every page was last changed on 2026-12-22 (docs/sessions/2026-12-22-ai-gap-service-pages.md);
    // a page without its own date falls back to the date sitemap.ts passes.
    for (const p of SERVICE_PAGES) {
      expect(at(p.slug), p.slug).toBe(p.lastModified ? `${p.lastModified}T00:00:00.000Z` : base.toISOString());
    }
    expect(at("form-5472-filing-service")).toBe("2026-12-22T00:00:00.000Z");
    const newest = [base.toISOString().slice(0, 10), ...SERVICE_PAGES.map((p) => p.lastModified ?? "")].sort().at(-1);
    expect(rows[0].lastModified.toISOString()).toBe(`${newest}T00:00:00.000Z`);
  });
});

// Keyword ownership within /services/* templates (audit §3, amended 2026-12-26):
// these checks preserve each service page's primary and secondary wording.
// The homepage owns the broad filing-service and preparation-service queries.
// Another service page may name that phrase only as a link to the template owner;
// in running text it would compete with the owner for the same query, which is
// what the Oct 4-11 ranking loss looked like.
describe("services pages: keyword ownership within service templates", () => {
  const owned = SERVICE_PAGES.flatMap((p) =>
    [p.keyword, ...p.secondaryKeywords].map((kw) => ({ owner: p.slug, kw: norm(kw) })),
  );

  it("no keyword is claimed by two service templates", () => {
    const kws = owned.map((o) => o.kw);
    expect(new Set(kws).size).toBe(kws.length);
  });

  // Visible running text of a page, with link labels removed (a link carrying
  // another page's keyword as its anchor points at that page; that is wanted).
  const runningText = (p: (typeof SERVICE_PAGES)[number]) =>
    norm(
      [p.title, p.metaDescription, p.h1, p.intro, ...p.sections.flatMap((s) => [s.heading, s.body]), ...p.faqs.flatMap((f) => [f.q, f.a])]
        .join(" \n ")
        .replace(/\[([^\]]+)\]\((\/[^)\s]*)\)/g, " ")
        .replace(/\*\*/g, "")
        .replace(/[^a-z0-9§$'\s-]/gi, " ")
        .replace(/-/g, " "),
    );

  for (const page of SERVICE_PAGES) {
    it(`${page.slug} does not use another page's keyword outside a link`, () => {
      // Mask the page's own keywords first: "late form 5472 filing service"
      // contains "form 5472 filing service" and belongs to the late page.
      let text = ` ${runningText(page)} `;
      for (const kw of [page.keyword, ...page.secondaryKeywords].map(norm).sort((a, b) => b.length - a.length)) {
        text = text.split(` ${kw} `).join(" ~ ").split(` ${kw}s `).join(" ~ ");
      }
      for (const o of owned) {
        if (o.owner === page.slug) continue;
        expect(text.includes(` ${o.kw} `), `"${o.kw}" (owned by ${o.owner})`).toBe(false);
      }
    });
  }
});
