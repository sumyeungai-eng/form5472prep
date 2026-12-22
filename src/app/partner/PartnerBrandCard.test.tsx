import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { PartnerBrandCard } from "./PartnerBrandCard";

it("admits links open on our site until the partner has another address", () => {
  const html = renderToStaticMarkup(<PartnerBrandCard displayName="Acme" clientHost={null} />);
  expect(html).toContain("open on form5472prep.com until you connect");
});

it("names the address client links open on", () => {
  const html = renderToStaticMarkup(<PartnerBrandCard displayName="Acme" clientHost="sign.acme.com" />);
  expect(html).toContain("open on sign.acme.com, never form5472prep.com");
});
