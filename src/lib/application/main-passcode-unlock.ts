import { limitGuesses, passcodeForm } from "@/lib/application/passcode-form";
import { safeEqual } from "@/lib/crypto";
import { getSiteBySlug } from "@/lib/db-sites";
import { activeMainPasscode, mainPasscodeCookie } from "@/lib/main-passcode";
import { requestBase } from "@/lib/public-base";
import { publicationPolicy } from "@/lib/publication-policy";
import { checkRateLimit } from "@/lib/ratelimit";
import { hashPasscode } from "@/lib/sharing/passcodes";

// The form page sends no referrer, so browsers submit it with an opaque Origin. That is safe to accept:
// the request does nothing without the passcode it carries.
export async function POST(request: Request, context: { params: Promise<{ slug: string }> }): Promise<Response> {
  const { slug } = await context.params;
  const page = new URL(`${requestBase(request)}/s/${encodeURIComponent(slug)}`), form = passcodeForm(request, page);
  try {
    const site = await getSiteBySlug(slug), expected = site && await activeMainPasscode(site);
    if (!site || !expected) {
      checkRateLimit(request);
      return form.refuse("This link does not need a passcode", 404, "unavailable");
    }
    limitGuesses(request, "main-passcode", site.id);
    const { passcode, version } = await form.read();
    if (version !== undefined && version.length < 200) page.searchParams.set("version", version);
    if (!passcode) return form.refuse("Please enter the passcode", 400, "empty");
    const shown = await publicationPolicy.externalSite(site);
    if (!safeEqual(hashPasscode(passcode), expected.hash) || !await publicationPolicy.allowsVersion(site, shown.currentVersionId))
      return form.refuse("Incorrect passcode", 403, "wrong");
    return form.admit(await mainPasscodeCookie(request, site, expected));
  } catch (error) {
    return form.failed(error);
  }
}
