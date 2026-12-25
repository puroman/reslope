/**
 * The artifact that a request manages at an address under /api/v1/admin/artifacts/<slug>/. `managementRole` accepts a
 * personal token with the power `artifacts` only for this artifact, only in this request, and only until it is answered.
 */
const running = new WeakMap<Request, string>();
export const administers = (request: Request, siteId: string) => running.get(request) === siteId;

export async function administering<T>(request: Request, siteId: string, work: () => Promise<T>): Promise<T> {
  running.set(request, siteId);
  try { return await work(); }
  finally { running.delete(request); }
}
