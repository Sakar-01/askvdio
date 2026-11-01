import { useEffect, useState } from "react";
import { API_URL } from "./api";

/**
 * Talks to the AskVdio browser extension through window.postMessage. The extension's
 * bridge content script runs on this site, announces itself, and stores the personal
 * key we hand it (a key, not the login session: sharing Supabase refresh tokens
 * between two clients gets the session revoked).
 */
const FROM_APP = "askvdio-app";
const FROM_EXT = "askvdio-ext";

export interface ExtensionStatus {
  installed: boolean;
  connected: boolean;
  version?: string;
}

type ExtMessage = { source: typeof FROM_EXT; type: string; connected?: boolean; version?: string; ok?: boolean };

function isExtMessage(e: MessageEvent): e is MessageEvent<ExtMessage> {
  return e.source === window && e.origin === window.location.origin && e.data?.source === FROM_EXT;
}

export function useExtension() {
  const [status, setStatus] = useState<ExtensionStatus>({ installed: false, connected: false });

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (!isExtMessage(e)) return;
      if (e.data.type === "hello" || e.data.type === "status") {
        setStatus({ installed: true, connected: Boolean(e.data.connected), version: e.data.version });
      } else if (e.data.type === "connected") {
        setStatus((s) => ({ ...s, installed: true, connected: Boolean(e.data.ok) }));
      }
    };
    window.addEventListener("message", onMessage);
    window.postMessage({ source: FROM_APP, type: "ping" }, window.location.origin);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  return status;
}

/** Hand a personal key to the extension. Resolves true once the extension confirms. */
export function connectExtension(key: string, email: string | null): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => done(false), 4000);
    const onMessage = (e: MessageEvent) => {
      if (isExtMessage(e) && e.data.type === "connected") done(Boolean(e.data.ok));
    };
    function done(ok: boolean) {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve(ok);
    }
    window.addEventListener("message", onMessage);
    window.postMessage(
      { source: FROM_APP, type: "connect", key, email, apiUrl: API_URL, appUrl: window.location.origin },
      window.location.origin,
    );
  });
}

export function disconnectExtension() {
  window.postMessage({ source: FROM_APP, type: "disconnect" }, window.location.origin);
}
