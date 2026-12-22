import { QuotaExceededError } from "@/lib/errors";

/** Zero means no limit. */
export interface Allowance { sites: number; bytes: number }
export interface Usage { sites: number; bytes: number }
export interface Demand { sites?: number; bytes: number }

const size = (bytes: number) => bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))}KB` : `${Math.round(bytes / 1048576 * 10) / 10}MB`;

/** Reads the usage only when a limit applies to what is asked for. */
export async function assertRoomFor({ sites = 0, bytes }: Demand, allowed: Allowance, holder: string, readUsage: () => Promise<Usage>): Promise<void> {
  const limitsSites = allowed.sites > 0 && sites > 0, limitsBytes = allowed.bytes > 0 && bytes > 0;
  if (!limitsSites && !limitsBytes) return;
  const used = await readUsage();
  if (limitsSites && used.sites + sites > allowed.sites) {
    throw new QuotaExceededError(
      `Site limit reached: this ${holder} already has ${used.sites} of ${allowed.sites} sites. Delete a site you no longer need, or publish a new version of an existing one instead of creating another.`,
      { kind: "sites", limit: allowed.sites, used: used.sites, requested: sites });
  }
  if (limitsBytes && used.bytes + bytes > allowed.bytes) {
    throw new QuotaExceededError(
      `Storage limit reached: ${size(used.bytes)} of ${size(allowed.bytes)} in use and this version needs ${size(bytes)} more. Published versions and current artifact data count toward storage.`,
      { kind: "bytes", limit: allowed.bytes, used: used.bytes, requested: bytes });
  }
}
