/** The administration pages. Those with a label are listed in the settings menu, in this order. */
export const adminRoutes = [
  { id: "admin", path: "/admin", view: "overview", label: "Overview" },
  { id: "admin-users", path: "/admin/users", view: "users", label: "Users" },
  { id: "admin-tenants", path: "/admin/tenants", view: "tenants", label: "Tenant management" },
  { id: "admin-tenant", path: "/admin/tenants/:tenantId", view: "tenant" },
  { id: "admin-sites", path: "/admin/sites", view: "sites", label: "Sites" },
  { id: "admin-authorization", path: "/admin/authorization", view: "authorization", label: "Authorization" },
  { id: "admin-settings", path: "/admin/settings", view: "settings", label: "Settings" },
  { id: "admin-system", path: "/admin/system", view: "system", label: "System" },
] as const;
export type AdminRoute = typeof adminRoutes[number];

export const adminNav = adminRoutes.flatMap(route => "label" in route ? [{ href: route.path, view: route.view, label: route.label }] : []);
