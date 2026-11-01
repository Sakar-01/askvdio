// Production URLs, used until the web app connects the extension. Connecting from a
// local dev app (localhost:5173) replaces them with that app's URLs. If you deploy
// elsewhere, update these AND the matching host_permissions / bridge "matches" in
// manifest.json.
export const DEFAULTS = {
  apiUrl: "https://askvdio-api.onrender.com",
  appUrl: "https://askvdio.vercel.app",
};

// Pages allowed to hand the extension a key (must match the bridge content script).
export const APP_ORIGINS = ["http://localhost:5173", "https://askvdio.vercel.app"];
