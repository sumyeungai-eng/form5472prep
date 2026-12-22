import { portalPage } from "@/lib/partner/portalPage";

// Partner portal stand-in for the filing page, which is our brand.
export function GET() {
  return portalPage(
    "Nothing to do right now",
    "There is nothing for you to complete or sign at the moment. Your provider will send you a link when there is.",
    200,
  );
}
