import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Puzzle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { BRAND } from "@/lib/brand";
import { connectExtension, disconnectExtension, useExtension } from "@/lib/extension";
import { Button } from "../ui/button";
import { Card, Spinner } from "../ui/primitives";

/** Gives the browser extension a personal key so it can send transcripts as this user. */
export function ExtensionConnect() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const ext = useExtension();
  const [params, setParams] = useSearchParams();
  const [busy, setBusy] = useState(false);
  const autoTried = useRef(false);

  const connect = async () => {
    setBusy(true);
    try {
      const key = await api.createApiKey("Browser extension");
      const ok = await connectExtension(key.key, user?.email ?? null);
      qc.invalidateQueries({ queryKey: ["api-keys"] });
      if (ok) toast.success("Extension connected. Open a YouTube video and click Index this video.");
      else toast.error("The extension didn't respond. Reload this page and try again.");
    } catch (e) {
      toast.error((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };

  // The extension popup opens /app/settings?connect=extension to connect in one click.
  useEffect(() => {
    if (params.get("connect") === "extension" && ext.installed && !ext.connected && !autoTried.current) {
      autoTried.current = true;
      setParams({}, { replace: true });
      connect();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ext.installed, ext.connected]);

  return (
    <Card id="extension" className="scroll-mt-20 p-6">
      <div className="flex items-start gap-3">
        <Puzzle className="mt-0.5 h-5 w-5 text-primary" />
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">Browser extension</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Adds an <strong>Index this video</strong> button to YouTube. It reads the transcript in your browser and sends
            it to {BRAND.name}.
          </p>

          {ext.connected ? (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <span className="flex items-center gap-1.5 text-sm font-medium text-success">
                <CheckCircle2 className="h-4 w-4" /> Connected{ext.version && ` · v${ext.version}`}
              </span>
              <Button size="sm" variant="ghost" onClick={disconnectExtension}>
                Disconnect
              </Button>
            </div>
          ) : ext.installed ? (
            <Button className="mt-4" onClick={connect} disabled={busy}>
              {busy && <Spinner />} Connect extension
            </Button>
          ) : (
            <div className="mt-4 space-y-3 text-sm">
              <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
                <li>
                  Download the <code>extension</code> folder from the{" "}
                  <a href={BRAND.extensionUrl} target="_blank" rel="noreferrer" className="font-medium text-primary hover:underline">
                    GitHub repo
                  </a>
                  .
                </li>
                <li>
                  In Chrome, Edge or Brave open <code>chrome://extensions</code>, turn on <strong>Developer mode</strong>,
                  click <strong>Load unpacked</strong> and pick the folder.
                </li>
                <li>Reload this page and click Connect.</li>
              </ol>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
