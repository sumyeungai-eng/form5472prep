"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { readableAccent } from "@/lib/partner/accent";

const DEFAULT_COLOR = "#1e3a8a";
const LOGO_MAX_BYTES = 500 * 1024; // same limit as src/lib/partner/branding.ts (server-only)
const INPUT =
  "mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal text-slate-900 focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent";
const BUTTON = "rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50";
const SECONDARY =
  "rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const CARD = "mt-6 rounded-2xl border border-slate-200 bg-white p-6";

type Message = { ok: boolean; text: string } | null;

async function call(url: string, init: RequestInit) {
  const res = await fetch(url, init);
  const data = (await res.json().catch(() => ({}))) as { error?: string; logoUrl?: string | null; connected?: boolean };
  if (!res.ok) throw new Error(data.error || "Could not save. Please try again.");
  return data;
}

function Status({ message }: { message: Message }) {
  return (
    <p role="status" className={`mt-3 text-sm empty:hidden ${message?.ok ? "text-emerald-700" : "text-rose-700"}`}>
      {message?.text}
    </p>
  );
}

export function BrandingForm(props: {
  brandName: string | null;
  fallbackName: string;
  logoUrl: string | null;
  accentColor: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  portalDomain: string | null;
  domainConnected: boolean;
  hostPrefixes: string[];
  clientMailSender: string | null; // null: not available, section hidden
  clientEmails: boolean;
  clientEmailsReady: boolean; // client links open on an address that is not ours
  replyTo: string;
}) {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(props.brandName ?? "");
  const [color, setColor] = useState(props.accentColor ?? DEFAULT_COLOR);
  const [email, setEmail] = useState(props.contactEmail ?? "");
  const [phone, setPhone] = useState(props.contactPhone ?? "");
  const [domain, setDomain] = useState(props.portalDomain ?? "");
  const [busy, setBusy] = useState(false);
  const [logoMessage, setLogoMessage] = useState<Message>(null);
  const [detailsMessage, setDetailsMessage] = useState<Message>(null);
  const [domainMessage, setDomainMessage] = useState<Message>(null);
  const [emailMessage, setEmailMessage] = useState<Message>(null);
  const shownName = name.trim() || props.fallbackName;

  async function run(setMessage: (m: Message) => void, work: () => Promise<Message>) {
    setBusy(true);
    setMessage(null);
    try {
      setMessage(await work());
      router.refresh();
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : "Could not save. Please try again." });
    } finally {
      setBusy(false);
    }
  }

  const patch = (body: Record<string, string | boolean>) =>
    call("/api/partner/brand", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  function uploadLogo(file: File) {
    void run(setLogoMessage, async () => {
      if (file.size > LOGO_MAX_BYTES) throw new Error("Keep the logo under 500 KB");
      await createImageBitmap(file).catch(() => {
        throw new Error("That file could not be read as an image. Try another one.");
      });
      const form = new FormData();
      form.append("logo", file);
      await call("/api/partner/brand/logo", { method: "POST", body: form });
      return { ok: true, text: "Logo saved." };
    });
  }

  function saveDetails(e: React.FormEvent) {
    e.preventDefault();
    void run(setDetailsMessage, async () => {
      await patch({
        brandName: name,
        // Leaving the default untouched keeps "no colour chosen".
        accentColor: color === DEFAULT_COLOR ? "" : color,
        contactEmail: email,
        contactPhone: phone,
      });
      return { ok: true, text: "Saved." };
    });
  }

  function saveDomain(e: React.FormEvent) {
    e.preventDefault();
    void run(setDomainMessage, async () => {
      await patch({ portalDomain: domain });
      return {
        ok: true,
        text: domain.trim() ? "Saved. Add the DNS record below, then check the connection." : "Web address removed.",
      };
    });
  }

  function checkDomain() {
    void run(setDomainMessage, async () => {
      const { connected } = await call("/api/partner/brand/check-domain", { method: "POST" });
      return connected
        ? { ok: true, text: "Connected. New client links now use your address." }
        : {
            ok: false,
            text: "Not connected yet. DNS can take a few hours, and we also have to switch the address on at our end. We check every hour, so you can come back later.",
          };
    });
  }

  return (
    <>
      <section className={CARD} aria-labelledby="preview-heading">
        <h2 id="preview-heading" className="text-lg font-semibold text-slate-900">Preview</h2>
        <div className="mt-3 overflow-hidden rounded-xl border border-slate-200">
          <div className="flex h-16 items-center border-b border-slate-200 px-4">
            {props.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={props.logoUrl} alt={shownName} className="max-h-10 max-w-[14rem] object-contain" />
            ) : (
              <span className="text-lg font-semibold text-slate-900">{shownName}</span>
            )}
          </div>
          <div className="bg-slate-50 px-4 py-6">
            <span className="inline-block rounded-lg px-4 py-2 text-sm font-medium text-white" style={{ backgroundColor: `rgb(${readableAccent(color)?.join(" ")})` }}>
              Continue
            </span>
            <p className="mt-4 text-sm text-slate-500">{[shownName, email.trim(), phone.trim()].filter(Boolean).join(" · ")}</p>
          </div>
        </div>
      </section>

      <section className={CARD}>
        <h2 className="text-lg font-semibold text-slate-900">Logo</h2>
        <p className="mt-1 text-sm text-slate-600">PNG, JPG or WebP, up to 500 KB. A wide logo on a white or clear background looks best.</p>
        <input
          ref={fileInput}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          aria-label="Logo file"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = ""; // so the same file can be chosen again
            if (file) uploadLogo(file);
          }}
        />
        <div className="mt-4 flex flex-wrap gap-3">
          <button type="button" disabled={busy} onClick={() => fileInput.current?.click()} className={BUTTON}>
            {props.logoUrl ? "Replace logo" : "Upload logo"}
          </button>
          {props.logoUrl && (
            <button
              type="button"
              disabled={busy}
              className={SECONDARY}
              onClick={() =>
                void run(setLogoMessage, async () => {
                  await call("/api/partner/brand/logo", { method: "DELETE" });
                  return { ok: true, text: "Logo removed. Your clients see your name instead." };
                })
              }
            >
              Remove
            </button>
          )}
        </div>
        <Status message={logoMessage} />
      </section>

      <form onSubmit={saveDetails} className={CARD}>
        <h2 className="text-lg font-semibold text-slate-900">Details</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-medium text-slate-700 sm:col-span-2">
            Name your clients see
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder={props.fallbackName} className={INPUT} />
          </label>
          <label className="text-sm font-medium text-slate-700">
            Contact email
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={120} className={INPUT} />
          </label>
          <label className="text-sm font-medium text-slate-700">
            Contact phone
            <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} className={INPUT} />
          </label>
          <label className="text-sm font-medium text-slate-700">
            Button colour
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="mt-1 block h-10 w-20 rounded-lg border border-slate-300" />
            <span className="mt-1 block text-xs font-normal text-slate-500">Used on the intake form. Light colours are darkened so text stays readable. The signing form stays navy.</span>
          </label>
        </div>
        <button type="submit" disabled={busy} className={`mt-5 ${BUTTON}`}>Save details</button>
        <Status message={detailsMessage} />
      </form>

      <form onSubmit={saveDomain} className={CARD}>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-semibold text-slate-900">Your own web address</h2>
          {props.portalDomain && (
            <span
              className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                props.domainConnected ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"
              }`}
            >
              {props.domainConnected ? "Connected" : "Not connected yet"}
            </span>
          )}
        </div>
        <p className="mt-1 text-sm text-slate-600">
          Client links can open on your own domain instead of ours. Start the address with one of: {props.hostPrefixes.join(", ")}.
        </p>
        <label className="mt-4 block text-sm font-medium text-slate-700">
          Web address
          <input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="sign.yourfirm.com" autoCapitalize="none" spellCheck={false} className={INPUT} />
        </label>
        {props.portalDomain && (
          <>
            <p className="mt-2 text-xs text-slate-500">
              If you change or remove this address, links already sent on it stop working and you will need to send new ones.
            </p>
            {!props.domainConnected && (
              <div className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-700">
                <p>Where you manage DNS for your domain, add this record:</p>
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 font-mono text-xs">
                  <dt>Type</dt><dd>CNAME</dd>
                  <dt>Name</dt><dd className="break-all">{props.portalDomain}</dd>
                  <dt>Value</dt><dd className="break-all">cname.vercel-dns.com</dd>
                </dl>
              </div>
            )}
          </>
        )}
        <div className="mt-5 flex flex-wrap gap-3">
          <button type="submit" disabled={busy} className={BUTTON}>Save address</button>
          {props.portalDomain && (
            <button type="button" disabled={busy} onClick={checkDomain} className={SECONDARY}>Check connection</button>
          )}
        </div>
        <Status message={domainMessage} />
      </form>

      {props.clientMailSender && (
        <section className={CARD}>
          <h2 className="text-lg font-semibold text-slate-900">Emails to your clients</h2>
          <p className="mt-1 text-sm text-slate-600">
            When this is on, each filing has an &ldquo;Email link&rdquo; button that sends the intake or sign link to your
            client in your name, with your logo. We email a client only when you press it. The email comes from{" "}
            {props.clientMailSender} and replies go to {props.replyTo}.
          </p>
          {!props.clientEmailsReady && (
            <p className="mt-2 text-sm text-amber-800">
              This works once your own web address above is connected, so the link in the email does not point to our site.
            </p>
          )}
          <label className="mt-4 flex items-center gap-3 text-sm font-medium text-slate-700">
            <input
              type="checkbox"
              checked={props.clientEmails}
              disabled={busy}
              className="h-4 w-4 accent-slate-900"
              onChange={(e) => {
                const clientEmails = e.target.checked;
                void run(setEmailMessage, async () => {
                  await patch({ clientEmails });
                  return { ok: true, text: clientEmails ? "On. Look for Email link on your filings." : "Off. We will not email your clients." };
                });
              }}
            />
            Let me email links to my clients from here
          </label>
          <Status message={emailMessage} />
        </section>
      )}
    </>
  );
}
