// Product name and links used across the UI.
export const BRAND = {
  name: "AskVdio",
  tagline: "Find the exact moment in any long video.",
  github: (import.meta.env.VITE_GITHUB_URL as string | undefined) || "https://github.com",
  contact: "hello@example.com",
  // Shared read-only account with pre-indexed videos, offered when YouTube blocks indexing.
  demoAccount: { email: "test@gmail.com", password: "test@123" },
};
