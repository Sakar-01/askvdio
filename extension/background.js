// Service worker: holds the personal key and makes every API call, so content
// scripts never see the key and requests aren't subject to YouTube's CORS.
import { APP_ORIGINS, DEFAULTS } from "./config.js";

async function getConfig() {
  const stored = await chrome.storage.local.get(["key", "apiUrl", "appUrl", "email"]);
  return {
    key: stored.key || null,
    apiUrl: stored.apiUrl || DEFAULTS.apiUrl,
    appUrl: stored.appUrl || DEFAULTS.appUrl,
    email: stored.email || null,
  };
}

async function api(path, init = {}) {
  const { key, apiUrl } = await getConfig();
  if (!key) return { ok: false, status: 401, code: "not_connected", message: "Connect the extension to AskVdio first." };
  let res;
  try {
    res = await fetch(`${apiUrl}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, ...(init.headers || {}) },
    });
  } catch {
    return {
      ok: false,
      status: 0,
      code: "offline",
      message: "Can't reach AskVdio. The free server may be waking up (about a minute); try again shortly.",
    };
  }
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* empty body */
  }
  if (res.ok) return { ok: true, data: body };
  if ([502, 503, 504].includes(res.status)) {
    return {
      ok: false,
      status: res.status,
      code: "server_unavailable",
      message: "AskVdio's free server restarted or is waking up. Wait a minute and try again.",
    };
  }
  const detail = body?.detail;
  const message =
    typeof detail === "string"
      ? detail
      : detail?.message ||
        (Array.isArray(detail) ? detail.map((d) => d.msg).join("; ") : null) ||
        (res.status === 401 ? "Your connection expired. Reconnect the extension in AskVdio Settings." : `Request failed (${res.status})`);
  return { ok: false, status: res.status, code: detail?.code || null, message };
}

function fromAppPage(sender) {
  try {
    return APP_ORIGINS.includes(new URL(sender.url).origin);
  } catch {
    return false;
  }
}

async function handle(msg, sender) {
  switch (msg?.type) {
    case "state": {
      const config = await getConfig();
      const usage = config.key ? await api("/me/usage") : null;
      return {
        connected: Boolean(config.key),
        email: config.email,
        appUrl: config.appUrl,
        apiUrl: config.apiUrl,
        usage: usage?.ok ? usage.data : null,
        usageError: usage && !usage.ok ? usage : null,
      };
    }
    case "import":
      return api("/videos/import", { method: "POST", body: JSON.stringify(msg.payload) });

    // From the AskVdio site (bridge.js): store the key it created for us.
    case "connect": {
      if (!fromAppPage(sender) || typeof msg.key !== "string") return { ok: false };
      const previous = await getConfig();
      await chrome.storage.local.set({
        key: msg.key,
        email: msg.email || null,
        apiUrl: msg.apiUrl || previous.apiUrl,
        appUrl: msg.appUrl || previous.appUrl,
      });
      const check = await api("/me/usage");
      if (!check.ok) await chrome.storage.local.set({ key: null });
      return { ok: check.ok, message: check.message };
    }
    // From the popup: a key pasted by hand.
    case "set-key": {
      if (sender.tab) return { ok: false };
      await chrome.storage.local.set({ key: msg.key.trim(), email: null });
      const check = await api("/me/usage");
      if (!check.ok) await chrome.storage.local.set({ key: null });
      return check;
    }
    case "disconnect":
      if (sender.tab && !fromAppPage(sender)) return { ok: false };
      // Forget the app/API URLs too, so the next connect starts from production.
      await chrome.storage.local.remove(["key", "email", "apiUrl", "appUrl"]);
      return { ok: true };
    case "status":
      return { connected: Boolean((await getConfig()).key), version: chrome.runtime.getManifest().version };
    default:
      return { ok: false, message: "Unknown message" };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handle(msg, sender).then(sendResponse, (err) => sendResponse({ ok: false, message: String(err?.message || err) }));
  return true; // async response
});
