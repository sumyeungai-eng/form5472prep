import { localeFromAcceptLanguage, localeFromCountry, normalizeLocale } from "@/i18n/locales";
import { NextResponse } from "next/server";
import { verifyMagicLinkToken } from "@/lib/magicLink";
import { makeUserToken } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { env } from "@/lib/env";
import { I18N_ENABLED } from "@/config/i18n-switch.mjs";

// Click target for magic-link emails. Implemented as a Route Handler (not a
// Server Component page) because Next.js only allows cookies().set() inside
// Route Handlers and Server Actions — calling it during a page render throws
// in production.
export const dynamic = "force-dynamic";

const USER_COOKIE = "fs_user";
const USER_TTL_SECONDS = 60 * 60 * 24 * 30;

export async function GET(req: Request, { params }: { params: { token: string } }) {
  const userId = verifyMagicLinkToken(decodeURIComponent(params.token));
  const origin = new URL(req.url).origin;

  if (!userId) {
    return NextResponse.redirect(`${origin}/sign-in?error=expired`, { status: 303 });
  }

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    return NextResponse.redirect(`${origin}/sign-in?error=not_found`, { status: 303 });
  }

  // Honor an optional ?next= deeplink so transactional emails can drop the
  // user directly onto the sign page (or any other in-app page) after auth.
  const safeNext = safeNextPath(new URL(req.url).searchParams.get("next"));

  // 303 ensures the browser follows with GET (POST/PUT semantics don't apply
  // here, but Vercel's edge can otherwise be inconsistent on 307 from a GET).
  const response = NextResponse.redirect(`${origin}${safeNext}`, { status: 303 });
  response.cookies.set({
    name: USER_COOKIE,
    value: makeUserToken(user.id),
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: USER_TTL_SECONDS,
  });
  // Language is a best-effort login preference, never part of checkout/webhook
  // user creation. Existing cookies always win over stored/account defaults.
  if (I18N_ENABLED) {
    try {
      const cookie = req.headers.get("cookie")?.split(";").find((part) => part.trim().startsWith("NEXT_LOCALE="));
      let locale = user.locale != null ? normalizeLocale(user.locale) : null;
      if (!locale) {
        locale = cookie ? normalizeLocale(cookie.trim().slice("NEXT_LOCALE=".length)) : localeFromAcceptLanguage(req.headers.get("accept-language"));
        if (!cookie && locale === "en") {
          const filing = await prisma.filing.findFirst({
            where: { userId: user.id, ownerCountryTaxResidence: { not: null } },
            orderBy: { updatedAt: "desc" },
            select: { ownerCountryTaxResidence: true },
          });
          locale = localeFromCountry(filing?.ownerCountryTaxResidence);
        }
        try {
          await prisma.user.update({ where: { id: user.id }, data: { locale } });
        } catch (error) {
          console.warn("[i18n] Could not save initial account language", error);
        }
      }
      if (!cookie) response.cookies.set("NEXT_LOCALE", locale, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
    } catch (error) {
      console.warn("[i18n] Could not restore account language", error);
    }
  }
  return response;
}

// Same-origin relative paths only, to prevent open redirects. Browsers turn
// "/\evil.com" into "//evil.com" and strip tabs/newlines, so backslashes and
// control characters are refused; checked raw and once-decoded so encoded
// forms like "/%5Cevil.com" or "/%2Fevil.com" are refused too.
function safeNextPath(next: string | null): string {
  const fallback = "/dashboard";
  if (!next) return fallback;
  let decoded: string;
  try {
    decoded = decodeURIComponent(next);
  } catch {
    return fallback;
  }
  for (const value of [next, decoded]) {
    if (!value.startsWith("/") || value[1] === "/" || /[\\\x00-\x1f\x7f-\x9f]/.test(value)) return fallback;
  }
  try {
    // Dot segments ("/..//evil.com") can still resolve to a "//" path, so
    // check the resolved URL and hand back its normalised path.
    const base = new URL(env.appUrl);
    const url = new URL(next, base);
    if (url.origin !== base.origin || url.pathname.startsWith("//")) return fallback;
    return url.pathname + url.search + url.hash;
  } catch {
    return fallback;
  }
}
