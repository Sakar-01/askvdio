import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { DemoUsageLine, WakingNotice } from "@/components/app/DemoNotices";
import { Logo, ThemeToggle } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/primitives";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useServerWaking } from "@/lib/serverWake";
import { cn } from "@/lib/utils";
import { WorkspaceView } from "./Workspace";

export default function DemoPage() {
  const { user } = useAuth();
  const waking = useServerWaking();
  const [params, setParams] = useSearchParams();
  const library = useQuery({ queryKey: ["demo-library"], queryFn: api.demoLibrary, retry: 8, retryDelay: 4000 });
  const selectedId = params.get("p") ?? library.data?.[0]?.id ?? null;
  const collection = useQuery({
    queryKey: ["demo", selectedId],
    queryFn: () => api.demoCollection(selectedId!),
    enabled: Boolean(selectedId),
    staleTime: Infinity,
  });

  return (
    <div className="flex h-screen flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b px-4">
        <Logo />
        <span className="hidden rounded-full border px-2 py-0.5 text-xs text-muted-foreground sm:inline">Live demo</span>
        <nav className="ml-2 flex min-w-0 flex-1 gap-1 overflow-x-auto" aria-label="Demo playlists">
          {library.data?.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setParams({ p: p.id })}
              className={cn(
                "shrink-0 rounded-md px-3 py-1.5 text-sm transition-colors hover:bg-accent",
                p.id === selectedId ? "bg-accent font-medium" : "text-muted-foreground",
              )}
            >
              <span className="line-clamp-1 max-w-[220px]">{p.title}</span>
            </button>
          ))}
        </nav>
        <ThemeToggle />
        <Button asChild size="sm">
          {user ? <Link to="/app">Open app</Link> : <Link to="/signup">Sign up free</Link>}
        </Button>
      </header>
      {waking && <WakingNotice />}

      <main className="min-h-0 flex-1">
        {collection.data ? (
          <WorkspaceView data={collection.data} demo chatFooter={<DemoUsageLine />} />
        ) : library.data && library.data.length === 0 ? (
          <div className="mx-auto flex max-w-md flex-col items-center gap-3 p-10 text-center">
            <p className="text-sm text-muted-foreground">The demo library is being set up. Index your own video with the extension in the meantime.</p>
            <Button asChild>
              <Link to="/signup">
                Get started free <ArrowRight />
              </Link>
            </Button>
          </div>
        ) : library.isError || collection.isError ? (
          <p className="p-10 text-center text-sm text-muted-foreground">Couldn't load the demo. Refresh in a minute.</p>
        ) : (
          <div className="grid gap-4 p-6 lg:grid-cols-[280px_1fr_380px]">
            <Skeleton className="h-96" />
            <Skeleton className="aspect-video" />
            <Skeleton className="h-96" />
          </div>
        )}
      </main>
    </div>
  );
}
