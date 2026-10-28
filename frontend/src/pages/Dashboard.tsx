import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock, ListVideo, MoreHorizontal, Plus, Trash2, VideoOff } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { AddCollectionDialog } from "@/components/app/AddCollectionDialog";
import { STAGE_LABEL, StatusBadge } from "@/components/app/StatusBadge";
import { UsageMeter } from "@/components/app/UsageMeter";
import { Button } from "@/components/ui/button";
import { Badge, Card, Progress, Skeleton } from "@/components/ui/primitives";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/radix";
import { api, ApiError } from "@/lib/api";
import { useIndexingRealtime } from "@/lib/realtime";
import type { Collection } from "@/lib/types";
import { fmtHours } from "@/lib/utils";

function CollectionCard({ c, onDelete }: { c: Collection; onDelete: () => void }) {
  const busy = c.status === "queued" || c.status === "indexing";
  return (
    <Card className="group relative overflow-hidden transition-shadow hover:shadow-md">
      <Link to={`/app/c/${c.id}`} className="block focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <div className="relative aspect-video bg-muted">
          {c.thumbnail_url && <img src={c.thumbnail_url} alt="" loading="lazy" className="h-full w-full object-cover" />}
          <div className="absolute left-2 top-2">
            <StatusBadge status={c.status} />
          </div>
        </div>
        <div className="p-4">
          <h3 className="line-clamp-2 font-semibold leading-snug">{c.title}</h3>
          <div className="mt-2 flex items-center gap-4 text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <ListVideo className="h-3.5 w-3.5" /> {c.video_count} video{c.video_count !== 1 && "s"}
            </span>
            <span className="flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" /> {fmtHours(c.total_seconds)}
            </span>
          </div>
          {busy && (
            <div className="mt-3 space-y-1.5">
              <Progress value={c.job?.progress ?? 0} />
              <p className="line-clamp-1 text-xs text-muted-foreground">
                {STAGE_LABEL[c.job?.stage ?? "queued"] ?? c.job?.stage} · {c.ready_count ?? 0}/{c.video_count} ready
              </p>
            </div>
          )}
          {c.status === "failed" && c.job?.error && <p className="mt-2 line-clamp-2 text-xs text-destructive">{c.job.error}</p>}
        </div>
      </Link>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon"
            variant="secondary"
            className="absolute right-2 top-2 h-7 w-7 opacity-0 shadow-sm transition-opacity focus:opacity-100 group-hover:opacity-100"
            aria-label="Collection actions"
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={onDelete}>
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </Card>
  );
}

export default function Dashboard() {
  const qc = useQueryClient();
  const collections = useQuery({
    queryKey: ["collections"],
    queryFn: api.collections,
    refetchInterval: (q) =>
      q.state.data?.some((c) => c.status === "queued" || c.status === "indexing") ? 5000 : false,
  });
  const usage = useQuery({ queryKey: ["usage"], queryFn: api.usage });
  const indexing = collections.data?.some((c) => c.status === "queued" || c.status === "indexing") ?? false;
  useIndexingRealtime([["collections"]], undefined, indexing);

  const del = useMutation({
    mutationFn: api.deleteCollection,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["collections"] });
      qc.invalidateQueries({ queryKey: ["usage"] });
      toast.success("Collection deleted");
    },
    onError: (e: ApiError) => toast.error(e.message),
  });

  const addButton = (open: () => void) => (
    <Button onClick={open}>
      <Plus /> Add video or playlist
    </Button>
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Your collections</h1>
          <p className="mt-1 text-sm text-muted-foreground">Each playlist or video becomes a searchable workspace.</p>
        </div>
        <AddCollectionDialog trigger={addButton} />
      </div>

      <Card className="mt-6 p-5">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">Usage</h2>
            {usage.data && (
              <Badge variant="secondary" className="capitalize">
                {usage.data.plan} plan
              </Badge>
            )}
          </div>
          <Link to="/app/settings" className="text-xs font-medium text-primary hover:underline">
            View plans
          </Link>
        </div>
        {usage.data ? (
          <UsageMeter usage={usage.data} compact />
        ) : usage.isError ? (
          <p className="text-sm text-destructive">{(usage.error as ApiError).message}</p>
        ) : (
          <Skeleton className="h-8 w-full" />
        )}
      </Card>

      <div className="mt-8">
        {collections.isLoading ? (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="aspect-[4/3]" />
            ))}
          </div>
        ) : collections.isError ? (
          <Card className="p-8 text-center text-sm text-destructive">{(collections.error as ApiError).message}</Card>
        ) : collections.data?.length === 0 ? (
          <div className="flex flex-col items-center rounded-xl border border-dashed px-6 py-16 text-center">
            <div className="grid h-12 w-12 place-items-center rounded-full bg-primary/10 text-primary">
              <VideoOff className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-lg font-semibold">No videos yet</h2>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">
              Paste a YouTube playlist or video. We'll index the captions so you can ask questions and jump to the exact
              moment.
            </p>
            <div className="mt-6">
              <AddCollectionDialog trigger={addButton} />
            </div>
          </div>
        ) : (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {collections.data?.map((c) => (
              <CollectionCard
                key={c.id}
                c={c}
                onDelete={() => {
                  if (window.confirm(`Delete "${c.title}"? This removes its index and chats.`)) del.mutate(c.id);
                }}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
