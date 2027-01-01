/** Carries the token of the page's session on every write. */
export const CSRF_HEADER = "Reslope-CSRF";
/** The same token in a form that the browser sends by itself. */
export const CSRF_FIELD = "csrf_token";
/** The server refused a write before it changed anything. Load the token again and repeat the request once. */
export const CSRF_REQUIRED = "csrf_token_required";
export const CSRF_PATH = "/api/v1/auth/csrf";
