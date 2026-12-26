import { clockSql, isIn, rbacQuery } from "@/lib/db";
import { listedSharingSql } from "@/lib/sharing/listing";
import { accessOf, type MainAccess } from "@/lib/sharing-access";
import type { SharingPolicy } from "@reslope/contracts/sharing-policy";

type Audience = SharingPolicy["audience"];
export interface ListedAccess { access: MainAccess; mainAudience: Audience }

export async function mainAccessBySlug(slugs: string[]): Promise<Map<string, ListedAccess>> {
  const unique = [...new Set(slugs)].filter(Boolean);
  const out = new Map<string, ListedAccess>();
  if (!unique.length) return out;
  const { audience } = listedSharingSql(clockSql());
  const rows = await rbacQuery(`SELECT s.slug, s.tenant_id, (${audience}) AS audience FROM sites s WHERE s.slug ${isIn(1)}`, [JSON.stringify(unique)]);
  for (const row of rows) {
    const mainAudience = String(row.audience) as Audience;
    out.set(String(row.slug), { mainAudience, access: accessOf(mainAudience, String(row.tenant_id ?? "")) });
  }
  return out;
}

export async function withMainAccess<T extends { slug?: string }>(items: T[]): Promise<(T & Partial<ListedAccess>)[]> {
  const bySlug = await mainAccessBySlug(items.map((item) => item.slug ?? ""));
  return items.map((item) => ({ ...item, ...(item.slug ? bySlug.get(item.slug) : undefined) }));
}
