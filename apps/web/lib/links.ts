/** Landing page link targets in one place. */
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

/** Where anyone gets free test USDC. */
export const FAUCET = "https://faucet.circle.com/";
