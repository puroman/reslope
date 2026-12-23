export function managementReasonHeaders(reason: string): Record<string, string> {
  return {
    "x-management-reason": encodeURIComponent(reason.replace(/\r\n?|\n/g, " ").trim()),
    "x-management-reason-encoding": "percent",
  };
}
