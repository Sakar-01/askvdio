// Defaults until the web app connects the extension (the connect message carries the
// real API and app URLs). If you deploy elsewhere, update these AND the matching
// host_permissions / bridge "matches" in manifest.json.
export const DEFAULTS = {
  apiUrl: "http://localhost:8000",
  appUrl: "http://localhost:5173",
};

// Pages allowed to hand the extension a key (must match the bridge content script).
export const APP_ORIGINS = ["http://localhost:5173", "https://askvdio.vercel.app"];
