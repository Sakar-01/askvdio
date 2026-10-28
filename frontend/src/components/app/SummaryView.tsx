import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { SummaryContent, Video } from "@/lib/types";
import { fmtTime } from "@/lib/utils";
import { Button } from "../ui/button";
import { Skeleton, Spinner } from "../ui/primitives";
import { TimestampChip, type SeekFn } from "./AnswerText";

function SummaryBody({ summary, video, onSeek }: { summary: SummaryContent; video: Video; onSeek: SeekFn }) {
  return (
    <div className="space-y-6">
      {summary.overview && <p className="text-[15px] leading-relaxed">{summary.overview}</p>}
      {summary.key_takeaways.length > 0 && (
        <div className="rounded-lg border bg-muted/40 p-4">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Key takeaways</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {summary.key_takeaways.map((k, i) => (
              <li key={i}>{k}</li>
            ))}
          </ul>
        </div>
      )}
      <ol className="space-y-5">
        {summary.chapters.map((ch, i) => (
          <li key={i} className="relative border-l-2 border-primary/20 pl-4">
            <div className="mb-1.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onSeek(video.position, ch.start_s, video.youtube_video_id)}
                className="font-mono text-xs text-primary hover:underline"
              >
                {fmtTime(ch.start_s)}
              </button>
              <h3 className="font-semibold">{ch.title}</h3>
            </div>
            <ul className="space-y-1.5 text-sm text-muted-foreground">
              {ch.points.map((p, j) => (
                <li key={j} className="leading-relaxed">
                  {p.text}
                  <TimestampChip
                    position={video.position}
                    t={p.t}
                    showVideo={false}
                    onSeek={onSeek}
                    youtubeVideoId={video.youtube_video_id}
                  />
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function SummaryView({ video, onSeek, demo = false }: { video: Video | null; onSeek: SeekFn; demo?: boolean }) {
  const qc = useQueryClient();
  const key = ["summary", demo ? "demo" : "user", video?.id];
  const query = useQuery({
    queryKey: key,
    queryFn: () => (demo ? api.demoSummary(video!.id) : api.summary(video!.id, false)),
    enabled: Boolean(video && video.status === "ready"),
    retry: false,
  });
  const generate = useMutation({
    mutationFn: () => api.summary(video!.id, true),
    onSuccess: (data) => {
      qc.setQueryData(key, data);
      qc.invalidateQueries({ queryKey: ["usage"] });
    },
  });

  if (!video) return <p className="text-sm text-muted-foreground">Select a video to see its summary.</p>;
  if (video.status !== "ready") {
    return <p className="text-sm text-muted-foreground">This video isn't indexed yet, so there's nothing to summarize.</p>;
  }
  if (query.isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    );
  }
  const summary = query.data?.summary;
  if (summary) return <SummaryBody summary={summary} video={video} onSeek={onSeek} />;
  if (demo) {
    return <p className="text-sm text-muted-foreground">No summary for this video in the demo. Sign up to generate summaries.</p>;
  }

  const err = generate.error as ApiError | null;
  return (
    <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed p-6">
      <div>
        <h3 className="font-semibold">Chapter-wise summary</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Skim this {fmtTime(video.duration_s)} video in two minutes: an overview plus key points for each{" "}
          {video.chapters.length ? "chapter" : "section"}, each with a timestamp.
        </p>
      </div>
      <Button onClick={() => generate.mutate()} disabled={generate.isPending}>
        {generate.isPending ? <Spinner /> : <Sparkles />}
        {generate.isPending ? "Summarizing… (up to a minute)" : "Generate summary"}
      </Button>
      {err && <p className="text-sm text-destructive">{err.message}</p>}
      <p className="text-xs text-muted-foreground">Summaries are saved, so each video counts once toward your plan.</p>
    </div>
  );
}
