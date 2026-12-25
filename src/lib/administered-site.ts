import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The artifact that the running request manages at an address under /api/v1/admin/artifacts/<slug>/. Only for it, and only
 * there, `managementRole` accepts a personal token with the power `artifacts`.
 */
export const administeredSite = new AsyncLocalStorage<string>();
