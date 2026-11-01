import { ChevronDown } from "lucide-react";
import type { Video } from "@/lib/types";
import { cn, fmtTime } from "@/lib/utils";

export function VideoList({
  videos,
  selectedId,
  onSelect,
  onSeekChapter,
}: {
  videos: Video[];
  selectedId: string | null;
  onSelect: (v: Video) => void;
  onSeekChapter: (v: Video, seconds: number) => void;
}) {
  return (
    <ul className="space-y-1 p-2">
      {videos.map((v) => {
        const selected = v.id === selectedId;
        return (
          <li key={v.id}>
            <button
              type="button"
              onClick={() => onSelect(v)}
              className={cn(
                "flex w-full gap-2.5 rounded-lg p-2 text-left transition-colors hover:bg-accent",
                selected && "bg-accent",
              )}
            >
              <div className="relative aspect-video w-24 shrink-0 overflow-hidden rounded-md bg-muted">
                {v.thumbnail_url && (
                  <img src={v.thumbnail_url} alt="" loading="lazy" className="h-full w-full object-cover" />
                )}
                <span className="absolute bottom-0.5 right-0.5 rounded bg-black/75 px-1 font-mono text-[10px] text-white">
                  {fmtTime(v.duration_s)}
                </span>
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-start gap-1">
                  <span className="mt-0.5 shrink-0 font-mono text-[11px] text-muted-foreground">{v.position}</span>
                  <span className="line-clamp-2 text-[13px] font-medium leading-snug">{v.title}</span>
                </div>
                {v.chapters.length > 0 && (
                  <div className="mt-1 flex items-center gap-0.5 text-[11px] text-muted-foreground">
                    {v.chapters.length} chapters
                    <ChevronDown className={cn("h-3 w-3 transition-transform", selected && "rotate-180")} />
                  </div>
                )}
              </div>
            </button>
            {selected && v.chapters.length > 0 && (
              <ul className="mb-2 ml-[38px] mt-1 space-y-0.5 border-l pl-2">
                {v.chapters.map((c) => (
                  <li key={c.start_s}>
                    <button
                      type="button"
                      onClick={() => onSeekChapter(v, c.start_s)}
                      className="flex w-full items-baseline gap-2 rounded px-1.5 py-1 text-left text-xs hover:bg-accent"
                    >
                      <span className="shrink-0 font-mono text-[11px] text-primary">{fmtTime(c.start_s)}</span>
                      <span className="line-clamp-1 text-muted-foreground">{c.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}
