import { useQueryClient } from "@tanstack/react-query";
import { RotateCw, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { BRAND } from "@/lib/brand";
import { supabase } from "@/lib/supabase";

/** Shown when YouTube refuses caption downloads from our server. Offers the shared
 * test account, whose videos are already indexed, so people can still try asking questions. */
export function YoutubeBlockedNotice({ onRetry, retrying }: { onRetry?: () => void; retrying?: boolean }) {
  const { email, password } = BRAND.demoAccount;
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [switching, setSwitching] = useState(false);

  const switchToTestAccount = async () => {
    setSwitching(true);
    await supabase.auth.signOut();
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setSwitching(false);
    if (error) {
      toast.error(`Couldn't sign in to the test account: ${error.message}`);
      navigate("/login");
      return;
    }
    qc.clear();
    navigate("/app");
  };

  return (
    <div className="flex shrink-0 flex-wrap items-start gap-3 border-b bg-destructive/5 px-4 py-3 text-sm">
      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium">YouTube is blocking caption downloads from our server right now.</p>
        <p className="text-muted-foreground">
          This is a limit on YouTube's side, so new videos can't be indexed at the moment. You can still try asking
          questions on videos that are already indexed with the test account:{" "}
          <span className="font-mono text-foreground">{email}</span> /{" "}
          <span className="font-mono text-foreground">{password}</span>
        </p>
      </div>
      <div className="flex gap-2">
        {onRetry && (
          <Button size="sm" variant="ghost" onClick={onRetry} disabled={retrying}>
            <RotateCw /> Retry
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={switchToTestAccount} disabled={switching}>
          {switching ? "Switching…" : "Use test account"}
        </Button>
      </div>
    </div>
  );
}
