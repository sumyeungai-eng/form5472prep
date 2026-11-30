import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ getAdminPrincipal: vi.fn() }));
const db = vi.hoisted(() => ({ findUnique: vi.fn(), update: vi.fn() }));
const filing = vi.hoisted(() => ({ findUnique: vi.fn(), update: vi.fn() }));
const settings = vi.hoisted(() => ({ findUnique: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() }));
const storage = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock("@/lib/admin/auth", () => auth);
vi.mock("@/lib/prisma", () => ({ prisma: { admin: db, filing, appSetting: settings } }));
vi.mock("@/lib/storage", () => storage);
import { GET, DELETE, POST } from "./route";
import { MAX_PREPARER_SIGNATURE_BYTES } from "@/lib/pdf/preparerSignature";

// Both drawings use the same handlers but never the same account column.
describe.each([
  { query: "", key: "preparerSignatureKey", saved: "signature.png" },
  { query: "?kind=name", key: "preparerNameKey", saved: "name.png" },
])("saved preparer drawing $key", ({ query, key, saved }) => {
  const request = () => new Request(`https://x.test/api/admin/preparer-signature${query}`);
  beforeEach(() => {
    vi.clearAllMocks();
    auth.getAdminPrincipal.mockResolvedValue({ adminId: "personal_1", email: "staff@example.test" });
    db.findUnique.mockResolvedValue({ preparerSignatureKey: "signature.png", preparerNameKey: "name.png" });
    storage.get.mockResolvedValue(new Uint8Array([1, 2, 3]));
  });

  it("requires authentication for GET and DELETE", async () => {
    auth.getAdminPrincipal.mockResolvedValue(null);
    expect((await GET(request())).status).toBe(401);
    expect((await DELETE(request())).status).toBe(401);
    expect(db.findUnique).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it("serves only the caller's own selected drawing without caching", async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(db.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "personal_1" } }));
    expect(storage.get).toHaveBeenCalledExactlyOnceWith(saved);
  });

  it("forgets only the selected drawing", async () => {
    expect((await DELETE(request())).status).toBe(200);
    expect(db.update).toHaveBeenCalledExactlyOnceWith({ where: { id: "personal_1" }, data: { [key]: null } });
  });

  it("returns 404 for an absent drawing without falling back to the other kind", async () => {
    db.findUnique.mockResolvedValue({ preparerSignatureKey: "signature.png", preparerNameKey: "name.png", [key]: null });
    expect((await GET(request())).status).toBe(404);
    expect(storage.get).not.toHaveBeenCalled();
  });

  it("returns 404 when the saved key's blob is missing", async () => {
    storage.get.mockRejectedValueOnce(Object.assign(new Error("missing blob"), { code: "ENOENT" }));
    expect((await GET(request())).status).toBe(404);
    expect(storage.get).toHaveBeenCalledExactlyOnceWith(saved);
  });

  it.each(["typo", "preparerName", ""])("rejects unknown kind=%s without reading or deleting the signature", async (kind) => {
    const unknownRequest = () => new Request(`https://x.test/api/admin/preparer-signature?kind=${kind}`);
    expect((await GET(unknownRequest())).status).toBe(400);
    expect((await DELETE(unknownRequest())).status).toBe(400);
    expect(db.findUnique).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
    expect(storage.get).not.toHaveBeenCalled();
  });

  it("shared-password sessions have nothing to reuse or forget", async () => {
    auth.getAdminPrincipal.mockResolvedValue({ adminId: null });
    expect((await GET(request())).status).toBe(404);
    expect((await DELETE(request())).status).toBe(200);
    expect(db.findUnique).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
    expect(storage.get).not.toHaveBeenCalled();
  });
});

describe.each(["name", "signature"] as const)("house preparer %s", kind => {
  const settingKey = `house_preparer_${kind}_key`;
  const savedKey = `house_preparer_${kind}_old.png`;
  const request = (method = "GET", body?: unknown, scope = "house") => new Request(
    `https://x.test/api/admin/preparer-signature?scope=${scope}&kind=${kind}`,
    { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) },
  );
  beforeEach(() => {
    vi.clearAllMocks();
    auth.getAdminPrincipal.mockResolvedValue({ adminId: null, email: null });
    settings.findUnique.mockReset().mockResolvedValue({ key: settingKey, value: savedKey });
    settings.upsert.mockReset().mockResolvedValue({});
    settings.deleteMany.mockReset().mockResolvedValue({ count: 1 });
    storage.get.mockReset().mockResolvedValue(new Uint8Array([1, 2, 3]));
    storage.put.mockReset().mockResolvedValue("stored");
  });

  it("serves the selected house image to a shared session without reading a personal account", async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(settings.findUnique).toHaveBeenCalledExactlyOnceWith({ where: { key: settingKey } });
    expect(storage.get).toHaveBeenCalledExactlyOnceWith(savedKey);
    expect(db.findUnique).not.toHaveBeenCalled();
  });

  it.each([null, "admin_2"])("saves and audits a house image with actor %s", async adminId => {
    auth.getAdminPrincipal.mockResolvedValue({ adminId });
    const png = await sharp({ create: { width: 600, height: 160, channels: 4, background: "#fff" } }).png().toBuffer();
    const response = await POST(request("POST", { png: `data:image/png;base64,${png.toString("base64")}` }));
    expect(response.status).toBe(200);
    const key = storage.put.mock.calls[0][0];
    expect(key).toMatch(new RegExp(`^house_preparer_${kind}_\\d+_[0-9a-f]{8}\\.png$`));
    expect(storage.put).toHaveBeenCalledWith(key, new Uint8Array(png), "image/png");
    expect(settings.upsert).toHaveBeenCalledExactlyOnceWith({ where: { key: settingKey }, create: { key: settingKey, value: key }, update: { value: key } });
    const [auditKey, auditBytes, contentType] = storage.put.mock.calls[1];
    expect(auditKey).toBe(`${key}.audit.json`);
    expect(contentType).toBe("application/json");
    expect(JSON.parse(Buffer.from(auditBytes).toString())).toEqual({
      actor: adminId ?? "shared", source: "admin", scope: "house", action: "save", field: `preparer_${kind}`,
      before: savedKey, after: key, changedAt: expect.any(String),
    });
    expect(db.update).not.toHaveBeenCalled();
    expect(filing.update).not.toHaveBeenCalled();
  });

  it.each([null, "admin_2"])("deletes only the house setting and audits actor %s", async adminId => {
    auth.getAdminPrincipal.mockResolvedValue({ adminId });
    expect((await DELETE(request("DELETE"))).status).toBe(200);
    expect(settings.deleteMany).toHaveBeenCalledExactlyOnceWith({ where: { key: settingKey } });
    expect(storage.put).toHaveBeenCalledTimes(1);
    expect(JSON.parse(Buffer.from(storage.put.mock.calls[0][1]).toString())).toEqual({
      actor: adminId ?? "shared", source: "admin", scope: "house", action: "delete", field: `preparer_${kind}`,
      before: savedKey, after: null, changedAt: expect.any(String),
    });
    expect(db.update).not.toHaveBeenCalled();
  });

  it("does not fall back to another image when a setting or blob is missing", async () => {
    settings.findUnique.mockResolvedValueOnce(null);
    expect((await GET(request())).status).toBe(404);
    expect(storage.get).not.toHaveBeenCalled();
    storage.get.mockRejectedValueOnce(new Error("missing"));
    expect((await GET(request())).status).toBe(404);
    expect(storage.get).toHaveBeenCalledExactlyOnceWith(savedKey);
  });

  it("allows repeated deletes of an absent setting", async () => {
    settings.findUnique.mockResolvedValue(null);
    expect((await DELETE(request("DELETE"))).status).toBe(200);
    expect(settings.deleteMany).toHaveBeenCalledExactlyOnceWith({ where: { key: settingKey } });
  });

  it("requires authentication for all house operations", async () => {
    auth.getAdminPrincipal.mockResolvedValue(null);
    expect((await GET(request())).status).toBe(401);
    expect((await POST(request("POST", {}))).status).toBe(401);
    expect((await DELETE(request("DELETE"))).status).toBe(401);
    expect(settings.findUnique).not.toHaveBeenCalled();
    expect(settings.upsert).not.toHaveBeenCalled();
    expect(settings.deleteMany).not.toHaveBeenCalled();
  });

  it("rejects unknown scopes for all operations", async () => {
    expect((await GET(request("GET", undefined, "typo"))).status).toBe(400);
    expect((await POST(request("POST", {}, "typo"))).status).toBe(400);
    expect((await DELETE(request("DELETE", undefined, "typo"))).status).toBe(400);
    expect(settings.findUnique).not.toHaveBeenCalled();
    expect(settings.upsert).not.toHaveBeenCalled();
    expect(settings.deleteMany).not.toHaveBeenCalled();
  });

  it("uses the same full PNG validation before saving a house image", async () => {
    const png = await sharp({ create: { width: 600, height: 160, channels: 4, background: "#fff" } }).png().toBuffer();
    const wide = await sharp({ create: { width: 4001, height: 1, channels: 4, background: "#fff" } }).png().toBuffer();
    const big = Buffer.alloc(MAX_PREPARER_SIGNATURE_BYTES + 1);
    png.subarray(0, 8).copy(big);
    for (const invalid of ["junk", ...[png.subarray(0, 80), big, wide].map(bytes => `data:image/png;base64,${bytes.toString("base64")}`)]) {
      expect((await POST(request("POST", { png: invalid }))).status).toBe(400);
    }
    expect(storage.put).not.toHaveBeenCalled();
    expect(settings.upsert).not.toHaveBeenCalled();
  });
});

describe("saving personal preparer images without a filing", () => {
  let png: Buffer;
  const dataUrl = (bytes: Uint8Array) => `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;
  function post(kind: string | null, body: unknown = { png: dataUrl(png) }) {
    return POST(new Request(`https://x.test/api/admin/preparer-signature${kind === null ? "" : `?kind=${kind}`}`, {
      method: "POST", body: JSON.stringify(body),
    }));
  }
  beforeEach(async () => {
    vi.clearAllMocks();
    auth.getAdminPrincipal.mockResolvedValue({ adminId: "personal_1", email: "staff@example.test" });
    storage.put.mockReset().mockResolvedValue("stored");
    db.update.mockReset().mockResolvedValue({});
    png = await sharp({ create: { width: 600, height: 160, channels: 4, background: "#fff" } }).png().toBuffer();
  });

  it.each([
    ["name", "preparerNameKey", "preparer_name"],
    ["signature", "preparerSignatureKey", "preparer_signature"],
    [null, "preparerSignatureKey", "preparer_signature"],
  ])("saves %s only on the caller's account, with a key-only audit record", async (kind, keyField, field) => {
    const response = await post(kind);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    const key = storage.put.mock.calls[0][0] as string;
    expect(key).toMatch(new RegExp(`^admin_personal_1_${field}_\\d+_[0-9a-f]{8}\\.png$`));
    expect(storage.put).toHaveBeenCalledWith(key, new Uint8Array(png), "image/png");
    expect(db.update).toHaveBeenCalledExactlyOnceWith({ where: { id: "personal_1" }, data: { [keyField]: key } });
    expect(db.findUnique).not.toHaveBeenCalled();
    expect(filing.findUnique).not.toHaveBeenCalled();
    expect(filing.update).not.toHaveBeenCalled();
    expect(storage.put).toHaveBeenCalledTimes(2);
    const [auditKey, auditBytes, contentType] = storage.put.mock.calls[1];
    expect(auditKey).toBe(`${key}.audit.json`);
    expect(contentType).toBe("application/json");
    const audit = Buffer.from(auditBytes).toString();
    expect(JSON.parse(audit)).toEqual({
      adminId: "personal_1", source: "admin", field, before: null,
      after: { [keyField]: key, savedBy: "staff@example.test" }, changedAt: expect.any(String),
    });
    expect(audit).not.toContain(dataUrl(png));
  });

  it("rejects shared-password sessions before saving anything", async () => {
    auth.getAdminPrincipal.mockResolvedValue({ adminId: null });
    const response = await post("name");
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Sign in with your own admin email to save images" });
    expect(storage.put).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it.each(["typo", "preparerName", ""])("rejects unknown kind=%s", async kind => {
    expect((await post(kind)).status).toBe(400);
    expect(storage.put).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it.each([null, "auth error"])("requires admin authentication (%s)", async failure => {
    if (failure) auth.getAdminPrincipal.mockRejectedValueOnce(new Error(failure));
    else auth.getAdminPrincipal.mockResolvedValueOnce(null);
    const response = await post("name");
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
    expect(storage.put).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it.each(["name", "signature"])("rejects invalid, truncated, oversized and over-dimensioned %s PNGs", async kind => {
    const fake = Buffer.concat([png.subarray(0, 8), Buffer.alloc(64, 7)]);
    const big = Buffer.alloc(MAX_PREPARER_SIGNATURE_BYTES + 1);
    png.subarray(0, 8).copy(big);
    const wide = await sharp({ create: { width: 4001, height: 1, channels: 4, background: "#fff" } }).png().toBuffer();
    const tall = await sharp({ create: { width: 1, height: 2001, channels: 4, background: "#fff" } }).png().toBuffer();
    for (const invalid of [null, {}, { png: 42 }, { png: "junk" }, ...[fake, png.subarray(0, 80), big, wide, tall].map(bytes => ({ png: dataUrl(bytes) }))]) {
      expect((await post(kind, invalid)).status).toBe(400);
    }
    expect(storage.put).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
    expect(filing.findUnique).not.toHaveBeenCalled();
    expect(filing.update).not.toHaveBeenCalled();
  });

  it("returns 400 for malformed JSON", async () => {
    expect((await POST(new Request("https://x.test/api/admin/preparer-signature?kind=name", {
      method: "POST", body: "{",
    }))).status).toBe(400);
    expect(storage.put).not.toHaveBeenCalled();
  });

  it("does not change the saved key when storage fails", async () => {
    storage.put.mockRejectedValueOnce(new Error("storage unavailable"));
    expect((await post("name")).status).toBe(500);
    expect(db.update).not.toHaveBeenCalled();
  });
});
