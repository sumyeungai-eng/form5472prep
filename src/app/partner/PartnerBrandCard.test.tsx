import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { PartnerBrandCard } from "./PartnerBrandCard";

it("admits links open on our site until the partner has another address", () => {
  const html = renderToStaticMarkup(<PartnerBrandCard displayName="Acme" clientHost={null} clientEmails={false} />);
  expect(html).toContain("open on form5472prep.com until you connect");
});

it("names the address client links open on", () => {
  const html = renderToStaticMarkup(<PartnerBrandCard displayName="Acme" clientHost="sign.acme.com" clientEmails={false} />);
  expect(html).toContain("open on sign.acme.com, never form5472prep.com");
  expect(html).toContain("We never email your clients");
});

it("stops saying we never email clients once the partner switches emails on", () => {
  const html = renderToStaticMarkup(<PartnerBrandCard displayName="Acme" clientHost={null} clientEmails />);
  expect(html).toContain("press Email link");
  expect(html).not.toMatch(/never (email|contact)/);
});
