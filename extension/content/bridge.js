// Runs on the AskVdio web app. Lets the app see whether the extension is installed
// and hand it a personal key (window.postMessage <-> extension messaging).
(() => {
  const FROM_APP = "askvdio-app";
  const FROM_EXT = "askvdio-ext";

  const reply = (data) => window.postMessage({ source: FROM_EXT, ...data }, window.location.origin);

  async function announce(type = "hello") {
    try {
      const status = await chrome.runtime.sendMessage({ type: "status" });
      reply({ type, connected: status.connected, version: status.version });
    } catch {
      /* extension was reloaded; this page needs a refresh */
    }
  }

  window.addEventListener("message", async (e) => {
    if (e.source !== window || e.origin !== window.location.origin || e.data?.source !== FROM_APP) return;
    const msg = e.data;
    if (msg.type === "ping") {
      announce("status");
    } else if (msg.type === "connect") {
      const result = await chrome.runtime.sendMessage({
        type: "connect",
        key: msg.key,
        email: msg.email,
        apiUrl: msg.apiUrl,
        appUrl: msg.appUrl,
      });
      reply({ type: "connected", ok: Boolean(result?.ok) });
    } else if (msg.type === "disconnect") {
      await chrome.runtime.sendMessage({ type: "disconnect" });
      announce("status");
    }
  });

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => announce());
  else announce();
})();
