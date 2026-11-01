import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardPaste, Clock, ListVideo, MoreHorizontal, PauseCircle, Puzzle, Trash2, VideoOff } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { ExpiryBadge } from "@/components/app/ExpiryBadge";
import { PasteTranscriptDialog } from "@/components/app/PasteTranscriptDialog";
import { UsageMeter } from "@/components/app/UsageMeter";
import { Button } from "@/components/ui/button";
import { Card, Skeleton } from "@/components/ui/primitives";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/radix";
import { api, ApiError } from "@/lib/api";
import { BRAND } from "@/lib/brand";
import { useExtension } from "@/lib/extension";
import type { Collection } from "@/lib/types";
import { fmtHours } from "@/lib/utils";

function CollectionCard({ c, onDelete }: { c: Collection; onDelete: () => void }) {
  return (
    <Card className="group relative overflow-hidden transition-shadow hover:shadow-md">
      <Link to={`/app/v/${c.id}`} className="block focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <div className="relative aspect-video bg-muted">
          {c.thumbnail_url && <img src={c.thumbnail_url} alt="" loading="lazy" className="h-full w-full object-cover" />}
          <div className="absolute left-2 top-2">
            <ExpiryBadge expiresAt={c.expires_at} className="bg-background/85" />
          </div>
        </div>
        <div className="p-4">
          <h3 className="line-clamp-2 font-semibold leading-snug">{c.title}</h3>
          <div className="mt-2 flex items-center gap-4 text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <ListVideo className="h-3.5 w-3.5" /> {c.youtube_playlist_id ? "Playlist · " : ""}
              {c.video_count} video{c.video_count !== 1 && "s"}
            </span>
            <span className="flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" /> {fmtHours(c.total_seconds)}
            </span>
          </div>
        </div>
      </Link>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon"
            variant="secondary"
            className="absolute right-2 top-2 h-7 w-7 opacity-0 shadow-sm transition-opacity focus:opacity-100 group-hover:opacity-100"
            aria-label="Actions"
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={onDelete}>
            <Trash2 /> Delete now
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </Card>
  );
}

function ExtensionHint() {
  return (
    <Card className="flex flex-wrap items-center gap-4 border-primary/30 bg-primary/[0.03] p-5">
      <div className="grid h-10 w-10 place-items-center rounded-lg bg-primary/10 text-primary">
        <Puzzle className="h-5 w-5" />
      </div>
      <div className="min-w-0 flex-1">
        <h2 className="font-semibold">Add videos in one click with the browser extension</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          On any YouTube video, click <strong>Index this video</strong>. It reads the transcript in your browser, so it
          works on every captioned video.
        </p>
      </div>
      <div className="flex gap-2">
        <Button asChild variant="outline">
          <a href={BRAND.extensionUrl} target="_blank" rel="noreferrer">
            Get the extension
          </a>
        </Button>
        <Button asChild>
          <Link to="/app/settings#extension">Connect it</Link>
        </Button>
      </div>
    </Card>
  );
}

export default function Dashboard() {
  const qc = useQueryClient();
  const extension = useExtension();
  const collections = useQuery({ queryKey: ["collections"], queryFn: api.collections, refetchOnWindowFocus: true });
  const usage = useQuery({ queryKey: ["usage"], queryFn: api.usage, refetchOnWindowFocus: true });

  const del = useMutation({
    mutationFn: api.deleteCollection,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["collections"] });
      toast.success("Deleted");
    },
    onError: (e: ApiError) => toast.error(e.message),
  });

  const pasteButton = (open: () => void) => (
    <Button onClick={open} variant={extension.connected ? "outline" : "default"}>
      <ClipboardPaste /> Paste transcript
    </Button>
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Your library</h1>
          <p className="mt-1 text-sm text-muted-foreground">Videos you add are kept for 2 days, then deleted.</p>
        </div>
        <PasteTranscriptDialog trigger={pasteButton} />
      </div>

      {!extension.connected && <ExtensionHint />}

      <Card className="p-5">
        <h2 className="mb-4 text-sm font-semibold">Today</h2>
        {usage.data ? (
          <>
            <UsageMeter usage={usage.data} compact />
            {usage.data.ai_paused && (
              <p className="mt-4 flex items-center gap-2 text-sm text-warning">
                <PauseCircle className="h-4 w-4" /> AI answers are paused for everyone until midnight IST. Search still
                works.
              </p>
            )}
          </>
        ) : usage.isError ? (
          <p className="text-sm text-destructive">{(usage.error as ApiError).message}</p>
        ) : (
          <Skeleton className="h-8 w-full" />
        )}
      </Card>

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
            Open a long video on YouTube and click <strong>Index this video</strong>, or paste its transcript here. Then ask
            questions and jump to the exact moment.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <PasteTranscriptDialog trigger={pasteButton} />
            <Button asChild variant="ghost">
              <Link to="/demo">Try the demo library</Link>
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {collections.data?.map((c) => (
            <CollectionCard
              key={c.id}
              c={c}
              onDelete={() => {
                if (window.confirm(`Delete "${c.title}" now? This removes its index and chats.`)) del.mutate(c.id);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
