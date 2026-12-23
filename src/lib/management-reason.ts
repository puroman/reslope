export { managementReasonHeaders } from "@reslope/contracts/management-reason";

export function managementReason(request: Request): string | null {
  let value = request.headers.get("x-management-reason");
  if (value === null) return null;
  const encoding = request.headers.get("x-management-reason-encoding");
  if (encoding) {
    if (encoding !== "percent") return null;
    try { value = decodeURIComponent(value); } catch { return null; }
  }
  value = value.replace(/\r\n?|\n/g, " ").trim();
  return value && value.length <= 500 && !value.includes("\0") ? value : null;
}
