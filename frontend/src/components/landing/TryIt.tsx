import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Link2, Sparkles } from "lucide-react";
import { useCallback, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api } from "@/lib/api";
import { fmtHours } from "@/lib/utils";
import type { SeekFn } from "../app/AnswerText";
import { ChatPanel, useAskStream } from "../app/ChatPanel";
import { Player, type PlayerHandle } from "../app/Player";
import { Button } from "../ui/button";
import { Card, Input, Skeleton } from "../ui/primitives";
import { Reveal } from "./Reveal";

const FREE_QUESTIONS = 3;
const STORAGE_KEY = "demo_questions_used";

function readUsed() {
  try {
    return Number(localStorage.getItem(STORAGE_KEY) || 0);
  } catch {
    return 0;
  }
}

export function TryIt() {
  const demo = useQuery({ queryKey: ["demo"], queryFn: api.demo, retry: false, staleTime: Infinity });
  const playerRef = useRef<PlayerHandle>(null);
  const [playerVideo, setPlayerVideo] = useState<string | null>(null);
  const [used, setUsed] = useState(readUsed);
  const [url, setUrl] = useState<string | null>(null);
  const [ownUrl, setOwnUrl] = useState(false);
  const ask = useAskStream({ path: "/demo/ask", auth: false });

  const videos = demo.data?.videos ?? [];
  const current = playerVideo ?? videos.find((v) => v.status === "ready")?.youtube_video_id ?? null;
  const remaining = Math.max(0, FREE_QUESTIONS - used);

  const onSeek: SeekFn = useCallback(
    (position, t, ytId) => {
      const v = videos.find((x) => (ytId ? x.youtube_video_id === ytId : x.position === position));
      if (v) playerRef.current?.seek(v.youtube_video_id, t);
    },
    [videos],
  );

  const send = (q: string) => {
    const next = used + 1;
    setUsed(next);
    try {
      localStorage.setItem(STORAGE_KEY, String(next));
    } catch {
      /* ignore */
    }
    ask.send(q);
  };

  const onUrlSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (url !== null && url.trim() !== demo.data?.source_url) setOwnUrl(true);
  };

  return (
    <section id="try" className="py-20">
      <div className="container">
        <Reveal>
          <Card className="overflow-hidden p-0">
            <div className="border-b bg-muted/30 p-5 sm:p-6">
              <div className="flex flex-wrap items-center gap-2">
                <Sparkles className="h-4 w-4 text-primary" />
                <h2 className="font-semibold">Try it now, no sign-up</h2>
                <span className="text-sm text-muted-foreground">
                  · {remaining} of {FREE_QUESTIONS} free questions left
                </span>
              </div>
              <form onSubmit={onUrlSubmit} className="mt-4 flex flex-col gap-2 sm:flex-row">
                <div className="relative flex-1">
                  <Link2 className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    className="pl-9"
                    value={url ?? demo.data?.source_url ?? ""}
                    onChange={(e) => {
                      setUrl(e.target.value);
                      setOwnUrl(false);
                    }}
                    placeholder="https://www.youtube.com/playlist?list=…"
                    aria-label="YouTube playlist URL"
                  />
                </div>
                <Button type="submit" variant="secondary">
                  Load playlist
                </Button>
              </form>
              {ownUrl ? (
                <p className="mt-2 text-sm">
                  Indexing your own playlist needs a free account.{" "}
                  <Link to="/signup" className="font-medium text-primary hover:underline">
                    Sign up free →
                  </Link>
                </p>
              ) : (
                demo.data && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Sample playlist, already indexed: <strong className="font-medium text-foreground">{demo.data.title}</strong>{" "}
                    · {demo.data.video_count} videos · {fmtHours(demo.data.total_seconds)}
                  </p>
                )
              )}
            </div>

            {demo.isLoading ? (
              <div className="grid gap-4 p-6 lg:grid-cols-2">
                <Skeleton className="aspect-video" />
                <Skeleton className="h-64" />
              </div>
            ) : demo.isError ? (
              <div className="flex flex-col items-center gap-3 p-10 text-center">
                <p className="max-w-md text-sm text-muted-foreground">
                  The live demo is being set up. Create a free account and try it on any YouTube playlist.
                </p>
                <Button asChild>
                  <Link to="/signup">
                    Get started free <ArrowRight />
                  </Link>
                </Button>
              </div>
            ) : (
              <div className="grid lg:grid-cols-[1.2fr_1fr]">
                <div className="border-b p-4 lg:border-b-0 lg:border-r">
                  <Player ref={playerRef} videoId={current} onRequestVideo={setPlayerVideo} />
                  <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                    {videos.slice(0, 12).map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => setPlayerVideo(v.youtube_video_id)}
                        className={`shrink-0 rounded-md border px-2 py-1 text-xs transition-colors hover:bg-accent ${
                          v.youtube_video_id === current ? "border-primary bg-primary/5 text-primary" : ""
                        }`}
                        title={v.title}
                      >
                        Video {v.position}
                      </button>
                    ))}
                  </div>
                </div>
                <ChatPanel
                  className="h-[440px]"
                  messages={ask.messages}
                  busy={ask.busy}
                  onSend={send}
                  onSeek={onSeek}
                  multiVideo={videos.length > 1}
                  disabled={remaining === 0 && !ask.busy}
                  disabledReason="You've used the free demo questions. Sign up free to keep asking."
                  suggestions={["What is this playlist about?", "Summarize video 1", "How do I cook a perfect steak?"]}
                  footer={
                    remaining === 0 && (
                      <Button asChild className="mt-2 w-full">
                        <Link to="/signup">
                          Sign up free to keep asking <ArrowRight />
                        </Link>
                      </Button>
                    )
                  }
                />
              </div>
            )}
          </Card>
        </Reveal>
      </div>
    </section>
  );
}
