/**
 * Landing page link targets in one place.
 * `/login` belongs to the auth milestone (M0) and is not built yet.
 */
export const LINKS = {
  getStarted: "/login",
  login: "/login",
  demo: "#dashboard",
} as const;

export const NAV_ITEMS = [
  { label: "Product", href: "#product" },
  { label: "Features", href: "#features" },
  { label: "How It Works", href: "#how-it-works" },
  { label: "Infrastructure", href: "#infrastructure" },
] as const;
