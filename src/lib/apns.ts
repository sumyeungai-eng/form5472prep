import crypto from "node:crypto";
import http2 from "node:http2";
import { notifyAdminBestEffort } from "@/lib/adminNotify";
import { prisma } from "@/lib/prisma";

// What a staff push is about. Sent as the top-level `kind` payload key so the
// iOS app can route a tap; never shown to anyone.
export type AdminPushKind =
  | "new_order"
  | "status_change"
  | "fax_delivered"
  | "fax_failed"
  | "fax_received"
  | "client_signed"
  | "ssn_submitted"
  | "customer_message"
  | "website_question"
  | "application_signed";

export type AdminPushApplicationType = "ein" | "itin" | "extension";

// Staff-only push. title/body must carry only an LLC/entity name and a fixed
// phrase: never SSN digits (not even last 4), message or question text, or a
// sender email address.
export type AdminPush = {
  title: string;
  body: string;
  threadId?: string;
  payload?: Record<string, string | number>;
  kind: AdminPushKind;
  filingId?: string;
  applicationType?: AdminPushApplicationType;
  applicationId?: string;
  // Outbound IRS fax: the Telnyx fax job id. Inbound fax: the ReceivedFax row id.
  faxId?: string;
  questionId?: string;
};

// Hard cap per APNs request (connect + send + response).
export const APNS_REQUEST_TIMEOUT_MS = 2500;
// Cap on how long a caller on a request path waits for a push.
export const ADMIN_PUSH_WAIT_MS = 3000;

let loggedMissingConfiguration = false;

export function apnsConfigured(): boolean {
  return [
    process.env.APNS_KEY_ID,
    process.env.APNS_TEAM_ID,
    process.env.APNS_P8,
    process.env.APNS_BUNDLE_ID,
  ].every(Boolean);
}

export function buildApnsJWT(now: number): string {
  const keyId = process.env.APNS_KEY_ID;
  const teamId = process.env.APNS_TEAM_ID;
  const privateKey = process.env.APNS_P8;
  if (!keyId || !teamId || !privateKey) {
    throw new Error("APNs signing configuration is incomplete");
  }

  const header = Buffer.from(
    JSON.stringify({ alg: "ES256", kid: keyId }),
  ).toString("base64url");
  const claims = Buffer.from(
    JSON.stringify({ iss: teamId, iat: now }),
  ).toString("base64url");
  const signingInput = `${header}.${claims}`;
  const signature = crypto.sign(null, Buffer.from(signingInput), {
    key: privateKey.replace(/\\n/g, "\n"),
    dsaEncoding: "ieee-p1363",
  });

  return `${signingInput}.${signature.toString("base64url")}`;
}

// Last-line guard: anything shaped like an SSN (3-2-4 digits, or 9 bare
// digits) is masked before it can leave in an alert. Callers already never
// pass one; this only protects against a future mistake.
const SSN_LIKE = /(?<!\d)\d{3}[- ]\d{2}[- ]\d{4}(?!\d)|(?<![\d-])\d{9}(?![\d-])/g;
function redactSsnLike(text: string): string {
  return text.replace(SSN_LIKE, "•••");
}

const ROUTING_KEYS = [
  "filingId",
  "applicationType",
  "applicationId",
  "faxId",
  "questionId",
] as const;

export function buildApsPayload(push: AdminPush): Record<string, unknown> {
  const routing: Record<string, string> = {};
  for (const key of ROUTING_KEYS) {
    const value = push[key];
    if (typeof value === "string" && value) routing[key] = value;
  }
  return {
    aps: {
      alert: {
        title: redactSsnLike(push.title),
        body: redactSsnLike(push.body),
      },
      sound: "default",
      "thread-id": push.threadId,
    },
    ...push.payload,
    kind: push.kind,
    ...routing,
  };
}

type ApnsResponse = {
  status: number;
  reason?: string;
};

export function postToApns(
  host: string,
  deviceToken: string,
  jwt: string,
  body: string,
  timeoutMs: number = APNS_REQUEST_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<ApnsResponse> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    let settled = false;
    let client: http2.ClientHttp2Session | undefined;

    const finish = (
      callback: () => void,
      hard = false,
    ) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      try {
        if (hard) client?.destroy();
        else client?.close();
      } catch {
        // Closing a broken session must not mask the result.
      }
      callback();
    };

    const timer = setTimeout(() => controller.abort(), timeoutMs);
    controller.signal.addEventListener("abort", () => {
      finish(() => reject(new Error("APNs request timed out")), true);
    });

    try {
      client = http2.connect(`https://${host}`);
    } catch (error) {
      finish(() => reject(error));
      return;
    }

    client.once("error", (error) => finish(() => reject(error), true));

    const request = client.request({
      [http2.constants.HTTP2_HEADER_METHOD]: "POST",
      [http2.constants.HTTP2_HEADER_PATH]: `/3/device/${deviceToken}`,
      authorization: `bearer ${jwt}`,
      "apns-topic": process.env.APNS_BUNDLE_ID!,
      "apns-push-type": "alert",
      "content-type": "application/json",
    }, { signal: controller.signal });

    let status = 0;
    let responseBody = "";
    request.setEncoding("utf8");
    request.on("response", (headers) => {
      status = Number(headers[http2.constants.HTTP2_HEADER_STATUS] ?? 0);
    });
    request.on("data", (chunk: string) => {
      responseBody += chunk;
    });
    request.once("error", (error) => finish(() => reject(error), true));
    request.once("end", () => {
      let reason: string | undefined;
      if (responseBody) {
        try {
          const parsed = JSON.parse(responseBody) as { reason?: unknown };
          if (typeof parsed.reason === "string") reason = parsed.reason;
        } catch {
          // APNs normally returns JSON errors. Keep the status if it does not.
        }
      }
      finish(() => resolve({ status, reason }));
    });
    request.end(body);
  });
}

type PushDevice = {
  id: string;
  apnsToken: string | null;
  apnsEnvironment: string | null;
};

// One send per (apnsToken, environment): re-logins leave several unrevoked
// rows carrying the same phone's token, which would otherwise buzz it twice.
export function dedupePushDevices(
  devices: PushDevice[],
): Array<{ id: string; apnsToken: string; environment: "sandbox" | "production" }> {
  const seen = new Set<string>();
  const out: Array<{ id: string; apnsToken: string; environment: "sandbox" | "production" }> = [];
  for (const device of devices) {
    if (!device.apnsToken) continue;
    const environment = device.apnsEnvironment === "sandbox" ? "sandbox" : "production";
    const key = `${device.apnsToken}|${environment}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: device.id, apnsToken: device.apnsToken, environment });
  }
  return out;
}

type SendOptions = {
  timeoutMs?: number;
  signal?: AbortSignal;
  post?: typeof postToApns;
};

// Never throws and never rejects: every failure is logged and swallowed.
export async function sendAdminPush(
  push: AdminPush,
  options: SendOptions = {},
): Promise<{ sent: number; skipped: boolean }> {
  try {
    if (!apnsConfigured()) {
      if (!loggedMissingConfiguration) {
        loggedMissingConfiguration = true;
        console.log("[apns] APNs is not configured; admin pushes are disabled");
      }
      return { sent: 0, skipped: true };
    }

    const now = new Date();
    const rows = await prisma.adminDeviceToken.findMany({
      where: {
        revokedAt: null,
        expiresAt: { gt: now },
        apnsToken: { not: null },
        admin: { active: true },
      },
      select: {
        id: true,
        apnsToken: true,
        apnsEnvironment: true,
      },
    });
    options.signal?.throwIfAborted();
    const devices = dedupePushDevices(rows);
    if (devices.length === 0) return { sent: 0, skipped: false };

    const jwt = buildApnsJWT(Math.floor(now.getTime() / 1000));
    const body = JSON.stringify(buildApsPayload(push));
    const post = options.post ?? postToApns;
    const timeoutMs = options.timeoutMs ?? APNS_REQUEST_TIMEOUT_MS;

    const results = await Promise.allSettled(
      devices.map(async (device) => {
        const host =
          device.environment === "sandbox"
            ? "api.sandbox.push.apple.com"
            : "api.push.apple.com";
        let response: ApnsResponse;
        try {
          response = await post(host, device.apnsToken, jwt, body, timeoutMs, ...(options.signal ? [options.signal] : []));
        } catch (error) {
          console.error(
            `[apns] push failed for device ${device.id}: ${error instanceof Error ? error.message : "unknown error"}`,
          );
          return false;
        }

        if (response.status === 200) return true;

        try {
          if (response.status === 410) {
            // Token is no longer valid for this app: clear it on every row
            // that carries it (older re-login rows included).
            await prisma.adminDeviceToken.updateMany({
              where: { apnsToken: device.apnsToken },
              data: { apnsToken: null },
            });
          } else if (response.reason === "BadDeviceToken") {
            // Usually a token/environment mismatch for this row only.
            await prisma.adminDeviceToken.update({
              where: { id: device.id },
              data: { apnsToken: null },
            });
          }
        } catch {
          console.error(`[apns] could not clear token for device ${device.id}`);
        }
        console.error(
          `[apns] push failed for device ${device.id}: ${response.status} ${response.reason ?? "unknown"}`,
        );
        return false;
      }),
    );

    const sent = results.filter(
      (result) => result.status === "fulfilled" && result.value === true,
    ).length;
    return { sent, skipped: false };
  } catch (error) {
    console.error(
      `[apns] unable to send admin push: ${error instanceof Error ? error.message : "unknown error"}`,
    );
    return { sent: 0, skipped: false };
  }
}

// For request paths (customer-facing routes, webhooks): waits at most
// ADMIN_PUSH_WAIT_MS via the same notifyAdminBestEffort mechanism the signing
// alerts use, so a slow or failing APNs can never fail or hang the response.
// Never throws.
export async function sendAdminPushBestEffort(push: AdminPush): Promise<void> {
  try {
    await notifyAdminBestEffort([() => sendAdminPush(push)], ADMIN_PUSH_WAIT_MS);
  } catch {
    // notifyAdminBestEffort never throws; belt and braces.
  }
}
