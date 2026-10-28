import { Play } from "lucide-react";
import ReactMarkdown from "react-markdown";
import type { Citation } from "@/lib/types";
import { cn, fmtTime } from "@/lib/utils";

const TOKEN = /\[v(\d+)@(\d+)\]/g;

export type SeekFn = (position: number, seconds: number, youtubeVideoId?: string | null) => void;

export function TimestampChip({
  position,
  t,
  showVideo,
  onSeek,
  youtubeVideoId,
  className,
}: {
  position: number;
  t: number;
  showVideo: boolean;
  onSeek: SeekFn;
  youtubeVideoId?: string | null;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => onSeek(position, t, youtubeVideoId)}
      className={cn(
        "mx-0.5 inline-flex translate-y-[-1px] items-center gap-1 rounded-md bg-primary/10 px-1.5 py-0.5 align-middle font-mono text-[11.5px] font-medium text-primary transition-colors hover:bg-primary hover:text-primary-foreground",
        className,
      )}
      title={`Jump to ${showVideo ? `video ${position} at ` : ""}${fmtTime(t)}`}
    >
      <Play className="h-2.5 w-2.5 fill-current" />
      {showVideo ? `Video ${position} · ${fmtTime(t)}` : fmtTime(t)}
    </button>
  );
}

/** Markdown answer where citation tokens like [v3@754] become clickable timestamp chips. */
export function AnswerText({
  content,
  citations,
  multiVideo,
  onSeek,
}: {
  content: string;
  citations: Citation[];
  multiVideo: boolean;
  onSeek: SeekFn;
}) {
  const byToken = new Map(citations.map((c) => [c.token, c]));
  // Turn tokens into links react-markdown can hand to our renderer.
  const md = content.replace(TOKEN, (_m, p, t) => ` [⏵](#cite-${p}-${t})`);
  return (
    <div className="prose-answer text-[14.5px] leading-relaxed [&_li]:my-1 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_p+p]:mt-3 [&_strong]:font-semibold [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5">
      <ReactMarkdown
        components={{
          a: ({ href, children }) => {
            const m = href?.match(/^#cite-(\d+)-(\d+)$/);
            if (!m) {
              return (
                <a href={href} target="_blank" rel="noreferrer" className="text-primary underline">
                  {children}
                </a>
              );
            }
            const position = Number(m[1]);
            const t = Number(m[2]);
            const c = byToken.get(`[v${position}@${t}]`);
            return (
              <TimestampChip
                position={position}
                t={t}
                showVideo={multiVideo}
                onSeek={onSeek}
                youtubeVideoId={c?.youtube_video_id}
              />
            );
          },
        }}
      >
        {md}
      </ReactMarkdown>
    </div>
  );
}
