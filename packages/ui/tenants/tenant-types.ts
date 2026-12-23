export type TenantRow = {
  id: string; name: string; slug: string; disabledAt: number | null; role: string;
  /** Only sent to platform administrators. */
  defaultUserCount?: number; siteCount?: number;
};

/** The two that every installation has. They cannot be disabled. */
export const systemTenant = (id: string) => id === "init" || id === "anonymous";
export const manages = ({ id, role }: TenantRow) => id !== "anonymous" && (role === "admin" || role === "platform-admin");
