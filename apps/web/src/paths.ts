export { mountPath as mountedPath } from "@reslope/contracts/mount-path";

export function loginPath(returnTo: string, guest = false): string {
  const params = new URLSearchParams({ return_to: returnTo });
  if (guest) params.set("guest", "1");
  return `/api/auth/login?${params}`;
}
