import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, Clock, Film, ListVideo, Lock } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, ApiError } from "@/lib/api";
import type { Preview } from "@/lib/types";
import { fmtHours, fmtTime } from "@/lib/utils";
import { Button } from "../ui/button";
import { Input, Spinner } from "../ui/primitives";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/radix";

export function AddCollectionDialog({ trigger }: { trigger: (open: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const qc = useQueryClient();
  const navigate = useNavigate();

  const previewMut = useMutation({ mutationFn: api.preview, onSuccess: setPreview });
  const createMut = useMutation({
    mutationFn: api.createCollection,
    onSuccess: (c) => {
      qc.invalidateQueries({ queryKey: ["collections"] });
      qc.invalidateQueries({ queryKey: ["usage"] });
      setOpen(false);
      navigate(`/app/c/${c.id}`);
    },
  });

  const reset = () => {
    setUrl("");
    setPreview(null);
    previewMut.reset();
    createMut.reset();
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (url.trim()) previewMut.mutate(url.trim());
  };

  const error = (previewMut.error || createMut.error) as ApiError | null;
  const existingId = (error?.detail as { id?: string } | undefined)?.id;
  const indexable = preview ? preview.video_count - preview.skipped_count : 0;

  return (
    <>
      {trigger(() => setOpen(true))}
      <Dialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) reset();
        }}
      >
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Add a video or playlist</DialogTitle>
            <DialogDescription>Paste a YouTube link. Videos need captions (most do).</DialogDescription>
          </DialogHeader>

          {!preview ? (
            <form onSubmit={submit} className="space-y-3">
              <Input
                autoFocus
                placeholder="https://www.youtube.com/playlist?list=…"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                aria-label="YouTube URL"
              />
              {error && (
                <p className="text-sm text-destructive">
                  {error.message}
                  {existingId && (
                    <Link to={`/app/c/${existingId}`} className="ml-1 underline" onClick={() => setOpen(false)}>
                      Open it
                    </Link>
                  )}
                </p>
              )}
              <div className="flex justify-end">
                <Button type="submit" disabled={!url.trim() || previewMut.isPending}>
                  {previewMut.isPending && <Spinner />} {previewMut.isPending ? "Checking…" : "Continue"}
                </Button>
              </div>
            </form>
          ) : (
            <div className="space-y-4">
              <div className="flex gap-4 rounded-lg border p-3">
                {preview.thumbnail_url && (
                  <img src={preview.thumbnail_url} alt="" className="aspect-video w-36 shrink-0 rounded-md object-cover" />
                )}
                <div className="min-w-0">
                  <p className="line-clamp-2 font-semibold">{preview.title}</p>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                    <span className="flex items-center gap-1.5">
                      {preview.kind === "playlist" ? <ListVideo className="h-4 w-4" /> : <Film className="h-4 w-4" />}
                      {preview.video_count} video{preview.video_count !== 1 && "s"}
                    </span>
                    <span className="flex items-center gap-1.5">
                      <Clock className="h-4 w-4" />
                      {fmtHours(preview.total_seconds)}
                    </span>
                  </div>
                </div>
              </div>

              {preview.skipped_count > 0 && (
                <div className="rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
                  <p className="flex items-center gap-1.5 font-medium text-warning">
                    <AlertTriangle className="h-4 w-4" /> {preview.skipped_count} video
                    {preview.skipped_count !== 1 && "s"} can't be indexed
                  </p>
                  <ul className="mt-1.5 space-y-0.5 text-xs text-muted-foreground">
                    {preview.videos
                      .filter((v) => v.skip_reason)
                      .slice(0, 5)
                      .map((v, i) => (
                        <li key={i} className="line-clamp-1">
                          {v.title}: {v.skip_reason}
                        </li>
                      ))}
                  </ul>
                </div>
              )}

              {preview.kind === "playlist" && (
                <ul className="max-h-48 space-y-1 overflow-y-auto rounded-lg border p-2 text-sm">
                  {preview.videos.map((v, i) => (
                    <li key={i} className="flex items-center gap-2 px-1">
                      <span className="w-5 shrink-0 text-right font-mono text-xs text-muted-foreground">{i + 1}</span>
                      <span className="line-clamp-1 flex-1">{v.title}</span>
                      <span className="shrink-0 font-mono text-xs text-muted-foreground">{fmtTime(v.duration_s)}</span>
                    </li>
                  ))}
                </ul>
              )}

              {preview.limit_error ? (
                <div className="flex items-start gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  <div>
                    <p className="font-medium">Plan limit reached</p>
                    <p className="text-muted-foreground">{preview.limit_error.message}</p>
                    <Link to="/app/settings" className="mt-1 inline-block font-medium text-primary hover:underline">
                      See plans
                    </Link>
                  </div>
                </div>
              ) : (
                indexable === 0 && <p className="text-sm text-destructive">None of these videos can be indexed.</p>
              )}
              {createMut.error && <p className="text-sm text-destructive">{(createMut.error as ApiError).message}</p>}

              <div className="flex items-center justify-between gap-2">
                <Button variant="ghost" onClick={() => setPreview(null)}>
                  <ArrowLeft /> Change link
                </Button>
                <Button
                  onClick={() => createMut.mutate(url.trim())}
                  disabled={Boolean(preview.limit_error) || indexable === 0 || createMut.isPending}
                >
                  {createMut.isPending && <Spinner />}
                  Index {indexable} video{indexable !== 1 && "s"}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
