import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Sparkles } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "@/lib/api";
import { useServerWaking } from "@/lib/serverWake";
import { fmtHours } from "@/lib/utils";
import type { SeekFn } from "../app/AnswerText";
import { DemoUsageLine, WakingNotice } from "../app/DemoNotices";
import { ChatPanel, useAskStream } from "../app/ChatPanel";
import { Player, type PlayerHandle } from "../app/Player";
import { Button } from "../ui/button";
import { Card, Skeleton } from "../ui/primitives";
import { Reveal } from "./Reveal";

const FALLBACK_QUESTIONS = ["What is this playlist about?", "Summarize video 1", "Where is the main idea explained?"];

/** Homepage strip: the first demo playlist with example question chips, no login. */
export function TryIt() {
  const waking = useServerWaking();
  const library = useQuery({ queryKey: ["demo-library"], queryFn: api.demoLibrary, retry: 8, retryDelay: 4000 });
  const first = library.data?.[0];
  const demo = useQuery({
    queryKey: ["demo", first?.id],
    queryFn: () => api.demoCollection(first!.id),
    enabled: Boolean(first),
    staleTime: Infinity,
  });
  const playerRef = useRef<PlayerHandle>(null);
  const [playerVideo, setPlayerVideo] = useState<string | null>(null);
  const ask = useAskStream({ path: `/demo/${first?.id}/ask` });

  const videos = demo.data?.videos ?? [];
  const current = playerVideo ?? videos[0]?.youtube_video_id ?? null;
  const questions = first?.example_questions.length ? first.example_questions : FALLBACK_QUESTIONS;

  const onSeek: SeekFn = useCallback(
    (position, t, ytId) => {
      const v = videos.find((x) => (ytId ? x.youtube_video_id === ytId : x.position === position));
      if (v) playerRef.current?.seek(v.youtube_video_id, t);
    },
    [videos],
  );

  return (
    <section id="try" className="py-20">
      <div className="container">
        <Reveal>
          <Card className="overflow-hidden p-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b bg-muted/30 p-5 sm:p-6">
              <Sparkles className="h-4 w-4 text-primary" />
              <h2 className="font-semibold">Try it now, no sign-up</h2>
              {first && (
                <span className="text-sm text-muted-foreground">
                  {first.title} · {first.video_count} videos · {fmtHours(first.total_seconds)}
                </span>
              )}
              <Button asChild variant="link" size="sm" className="ml-auto">
                <Link to="/demo">
                  Open the full demo <ArrowRight />
                </Link>
              </Button>
            </div>
            {waking && <WakingNotice />}

            {demo.data ? (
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
                  className="h-[460px]"
                  messages={ask.messages}
                  busy={ask.busy}
                  onSend={(q) => ask.send(q)}
                  onSeek={onSeek}
                  multiVideo={videos.length > 1}
                  suggestions={questions}
                  footer={<DemoUsageLine />}
                />
              </div>
            ) : library.data?.length === 0 || library.isError ? (
              <div className="flex flex-col items-center gap-3 p-10 text-center">
                <p className="max-w-md text-sm text-muted-foreground">
                  The demo library is being set up. Create a free account and index any YouTube video with the extension.
                </p>
                <Button asChild>
                  <Link to="/signup">
                    Get started free <ArrowRight />
                  </Link>
                </Button>
              </div>
            ) : (
              <div className="grid gap-4 p-6 lg:grid-cols-2">
                <Skeleton className="aspect-video" />
                <Skeleton className="h-64" />
              </div>
            )}
          </Card>
        </Reveal>
      </div>
    </section>
  );
}
