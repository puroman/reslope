const AUTH_CHANGE_COOKIE = "reslope_auth_change";
/** The name and path of the short-lived mark that tells other tabs about a sign-in. Over HTTPS no other host can set it. */
export const authChangeCookie = (secure: boolean, basePath: string) =>
  secure ? { name: "__Host-" + AUTH_CHANGE_COOKIE, path: "/" } : { name: AUTH_CHANGE_COOKIE, path: basePath || "/" };
