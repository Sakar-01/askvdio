import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

export function WakingNotice({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-2 border-b bg-primary/5 px-4 py-2 text-sm", className)} role="status">
      <Loader2 className="h-4 w-4 animate-spin text-primary" />
      Starting server, about a minute. The free server sleeps when nobody is using it.
    </div>
  );
}

/** Answers left today, for guests (by IP) or the signed-in user. */
export function DemoUsageLine() {
  const { user } = useAuth();
  const usage = useQuery({ queryKey: ["demo-usage"], queryFn: api.demoUsage, retry: false });
  if (!usage.data) return null;
  const left = Math.max(0, usage.data.limit - usage.data.ai_answers);
  return (
    <p className="mt-2 text-center text-xs text-muted-foreground">
      {usage.data.ai_paused
        ? "AI answers are paused for today; you'll get matching moments instead."
        : `${left} of ${usage.data.limit} AI answers left today.`}{" "}
      {!user && (
        <Link to="/signup" className="font-medium text-primary hover:underline">
          Sign in for 30 a day →
        </Link>
      )}
    </p>
  );
}
