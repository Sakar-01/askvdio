import { useQuery } from "@tanstack/react-query";
import { ExtensionConnect } from "@/components/app/ExtensionConnect";
import { McpConnect } from "@/components/app/McpConnect";
import { UsageMeter } from "@/components/app/UsageMeter";
import { Card, Skeleton } from "@/components/ui/primitives";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";

export default function Settings() {
  const { user } = useAuth();
  const usage = useQuery({ queryKey: ["usage"], queryFn: api.usage });
  const provider = user?.app_metadata?.provider as string | undefined;

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>

      <Card className="p-6">
        <h2 className="font-semibold">Profile</h2>
        <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">Name</dt>
            <dd className="mt-1 font-medium">{usage.data?.name || (user?.user_metadata?.full_name as string) || "-"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Email</dt>
            <dd className="mt-1 truncate font-medium">{user?.email}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Sign-in method</dt>
            <dd className="mt-1 font-medium capitalize">{provider === "google" ? "Google" : "Email"}</dd>
          </div>
        </dl>
      </Card>

      <Card className="p-6">
        <h2 className="font-semibold">
          Usage today <span className="font-normal text-muted-foreground">· resets at midnight IST</span>
        </h2>
        <div className="mt-5">{usage.data ? <UsageMeter usage={usage.data} /> : <Skeleton className="h-20" />}</div>
        {usage.data && (
          <p className="mt-4 text-xs text-muted-foreground">
            Everything is free. Videos up to {usage.data.limits.max_video_seconds / 3600} hours, up to{" "}
            {usage.data.limits.playlist_max_videos} per playlist, kept for {usage.data.limits.video_ttl_days} days. When AI
            answers run out, search still works.
          </p>
        )}
      </Card>

      <ExtensionConnect />
      <McpConnect />
    </div>
  );
}
