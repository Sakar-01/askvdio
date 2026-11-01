import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ClipboardPaste, FileText, Info } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "@/lib/api";
import type { ParsedTranscript } from "@/lib/types";
import { fmtTime } from "@/lib/utils";
import { Button } from "../ui/button";
import { Input, Label, Spinner } from "../ui/primitives";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/radix";

const MAX_SECONDS = 2 * 3600;

/** Title from YouTube's public oEmbed endpoint, fetched by the browser. Best effort. */
async function lookupTitle(url: string): Promise<string | null> {
  try {
    const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`);
    return res.ok ? ((await res.json()) as { title?: string }).title ?? null : null;
  } catch {
    return null;
  }
}

export function PasteTranscriptDialog({ trigger }: { trigger: (open: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [parsed, setParsed] = useState<ParsedTranscript | null>(null);
  const qc = useQueryClient();
  const navigate = useNavigate();

  const parse = useMutation({ mutationFn: api.parseTranscript, onSuccess: setParsed });
  const create = useMutation({
    mutationFn: () =>
      api.importVideo({ video_id: url.trim(), title: title.trim() || undefined, segments: parsed!.segments, source: "paste" }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["collections"] });
      qc.invalidateQueries({ queryKey: ["usage"] });
      setOpen(false);
      navigate(`/app/v/${r.collection_id}`);
    },
  });

  const reset = () => {
    setUrl("");
    setTitle("");
    setText("");
    setParsed(null);
    parse.reset();
    create.reset();
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!parsed) parse.mutate(text);
    else create.mutate();
  };

  const tooLong = parsed ? parsed.duration_s > MAX_SECONDS + 30 : false;
  const error = (parse.error || create.error) as ApiError | null;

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
            <DialogTitle>Paste a transcript</DialogTitle>
            <DialogDescription>No extension? Copy YouTube's own transcript and paste it here.</DialogDescription>
          </DialogHeader>

          <details className="group rounded-lg border bg-muted/40 p-3 text-sm">
            <summary className="flex cursor-pointer items-center gap-2 font-medium">
              <Info className="h-4 w-4 text-primary" /> How to copy the transcript
            </summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted-foreground">
              <li>Open the video on YouTube and click <strong>…more</strong> under the title.</li>
              <li>
                Click <strong>Show transcript</strong>. Keep timestamps on.
              </li>
              <li>Select all the lines in the transcript panel (click the first line, shift-click the last) and copy.</li>
            </ol>
          </details>

          <form onSubmit={submit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="paste-url">Video link</Label>
              <Input
                id="paste-url"
                required
                placeholder="https://www.youtube.com/watch?v=…"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onBlur={async () => {
                  if (url.trim() && !title) setTitle((await lookupTitle(url.trim())) ?? "");
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="paste-title">
                Title <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Input id="paste-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Lecture 4: Dynamic Programming" />
            </div>

            {!parsed ? (
              <div className="space-y-1.5">
                <Label htmlFor="paste-text">Transcript</Label>
                <textarea
                  id="paste-text"
                  required
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  rows={8}
                  placeholder={"0:00\nWelcome back, today we cover…\n0:06\nLet's start with the Fibonacci example…"}
                  className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 font-mono text-xs shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
            ) : (
              <div className="rounded-lg border p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-medium">
                    <FileText className="h-4 w-4 text-primary" /> {parsed.count} lines · {fmtTime(parsed.duration_s)}
                  </span>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setParsed(null)}>
                    Edit text
                  </Button>
                </div>
                <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                  {parsed.segments.slice(0, 4).map((s, i) => (
                    <li key={i} className="line-clamp-1">
                      <span className="mr-2 font-mono text-primary">{fmtTime(s.start)}</span>
                      {s.text}
                    </li>
                  ))}
                  {parsed.count > 4 && <li>…</li>}
                </ul>
                {tooLong && (
                  <p className="mt-2 text-sm text-destructive">Videos up to 2 hours are supported on the free version.</p>
                )}
              </div>
            )}

            {error && <p className="text-sm text-destructive">{error.message}</p>}

            <div className="flex justify-end">
              <Button
                type="submit"
                disabled={!url.trim() || !text.trim() || parse.isPending || create.isPending || tooLong}
              >
                {(parse.isPending || create.isPending) && <Spinner />}
                {!parsed ? (
                  <>
                    <ClipboardPaste /> Check transcript
                  </>
                ) : create.isPending ? (
                  "Indexing…"
                ) : (
                  "Index video"
                )}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
