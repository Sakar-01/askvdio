// Product name and links used across the UI.
const github = (import.meta.env.VITE_GITHUB_URL as string | undefined) || "https://github.com";

export const BRAND = {
  name: "AskVdio",
  tagline: "Find the exact moment in any long video.",
  github,
  // The extension is loaded unpacked from the repo's extension/ folder.
  extensionUrl: (import.meta.env.VITE_EXTENSION_URL as string | undefined) || `${github}/tree/main/extension`,
  contact: "hello@example.com",
};
