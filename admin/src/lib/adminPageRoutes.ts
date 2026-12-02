export const ADMIN_PAGE_ROUTES = {
  dashboard: "/",
  customers: "/?tab=customers",
  employees: "/?tab=employees",
  furniture: "/?tab=furniture",
  floors: "/?tab=floors",
  walls: "/?tab=walls",
  projects: "/?tab=projects",
} as const;

export type AdminPage = keyof typeof ADMIN_PAGE_ROUTES;

export function getAdminPagePath(page: AdminPage) {
  return ADMIN_PAGE_ROUTES[page];
}
