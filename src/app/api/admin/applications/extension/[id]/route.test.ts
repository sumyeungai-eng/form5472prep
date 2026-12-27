import { beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { extensionApplication: db } }));
vi.mock("@/lib/admin/auth", () => ({ isAdmin: async () => true }));
vi.mock("@/lib/fax/extension", () => ({
  appendNote: () => "note", auditLine: () => "line", EXTENSION_FORM_FIELDS: ["llcName"], extensionFaxInFlight: () => false,
}));

import { PATCH } from "./route";

const save = (body: object) =>
  PATCH(new Request("https://x.test", { method: "PATCH", body: JSON.stringify(body) }), { params: { id: "x1" } });

beforeEach(() => {
  vi.resetAllMocks();
  db.update.mockResolvedValue({ status: "IN_REVIEW" });
});

it("keeps the contact email of a partner's order, because our emails go there", async () => {
  db.findUnique.mockResolvedValue({ partnerId: "p1", email: "desk@acme.test", fullName: "Acme" });
  expect((await save({ email: "client@e.test" })).status).toBe(409);
  expect(db.update).not.toHaveBeenCalled();
  // The form always sends the email along with the other fields.
  expect((await save({ email: "desk@acme.test", fullName: "Acme Ltd" })).status).toBe(200);

  db.findUnique.mockResolvedValue({ partnerId: null, email: "old@e.test" });
  expect((await save({ email: "new@e.test" })).status).toBe(200);
});
