import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { PartnerBrandCard } from "./PartnerBrandCard";

const card = (portalActive: boolean) =>
  renderToStaticMarkup(<PartnerBrandCard brandName="Acme" fallbackName="Acme Ltd" portalActive={portalActive} />);

it("says clients still see our name while the neutral domain is off", () => {
  expect(card(false)).toContain("still carry the Form5472 Prep name and logo");
  expect(card(false)).not.toContain("show them our name");
});

it("says clients never see our name once the neutral domain is on", () => {
  expect(card(true)).toContain("show them our name or prices");
  expect(card(true)).not.toContain("still carry");
});
