// The API lives under /api/v1. A few addresses outside it never move, because other services or
// stored pages hold them: sign-in and connector callbacks, Slack, previews and thumbnails.

/** Every API answer carries this header. A server without it, up to 0.2, only knows the old addresses. */
export const API_VERSION_HEADER = "Reslope-Api-Version";
export const API_VERSION = "1";

const MOVED = /^\/api\/(?:admin|auth\/(?:me|logout)|authorization|collections|device|grep|me|notifications|operations|search|shares|sites|tags|tenants|uploads|users)(?=[/?]|$)/;
const ALWAYS_V1 = /^\/api\/v1\/(?:anonymous-feed|auth\/app-session|auth\/csrf|explore|feed|instance|launch|oauth|publications|templates|sites|abuse-reports|auth\/management-credential|me\/(?:agent-grants|sites|connections\/[^/]+\/agent-grant)|admin\/(?:agent-grants|abuse-reports|certificates|cloud-policy|domains|sites?(?:-[a-z]+)?|workspaces(?!\/availability(?:\?|$)))|artifacts\/[^/]+\/(?:hosts|site|site-[a-z]+|records|public-[a-z]+))(?=[/?]|$)/;

/** Turns an address from before 0.4, such as /api/v1/tenants, into today's. Others stay as they are. */
export function currentApiPath(path: string): string {
  return path.replace(/^\/api\/v1\/(admin\/)?tenants(?=[/?]|$)/, "/api/v1/$1workspaces")
    .replace(/^(\/api\/v1\/admin\/users\/[^/?]+)\/tenant(?=[/?]|$)/, "$1/workspace");
}

/** Today's address for one from before 0.3, such as /api/sites/x, which no longer works. Null for any other. */
export function replacedApiPath(path: string): string | null {
  if (!MOVED.test(path)) return null;
  return currentApiPath(path.replace(/^\/api\/((?:me|admin)\/)?sites(?=[/?]|$)/, "/api/$1artifacts").replace(/^\/api\//, "/api/v1/"));
}

/** The address the same call had before 0.3. */
export function previousApiPath(path: string): string {
  if (!path.startsWith("/api/v1/") || ALWAYS_V1.test(path)) return path;
  return path.replace("/api/v1/", "/api/").replace(/^\/api\/((?:me|admin)\/)?artifacts(?=[/?]|$)/, "/api/$1sites")
    .replace(/^\/api\/(admin\/)?workspaces(?=[/?]|$)/, "/api/$1tenants").replace(/^(\/api\/admin\/users\/[^/?]+)\/workspace(?=[/?]|$)/, "$1/tenant");
}
