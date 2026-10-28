import type { Usage } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Progress } from "../ui/primitives";

const ROWS: { key: keyof Usage["used"]; label: string; unit?: string }[] = [
  { key: "questions", label: "Questions this month" },
  { key: "playlists", label: "Collections" },
  { key: "video_hours", label: "Video hours", unit: "h" },
  { key: "summaries", label: "Summaries this month" },
];

export function UsageMeter({ usage, compact = false }: { usage: Usage; compact?: boolean }) {
  return (
    <div className={cn("grid gap-4", compact ? "grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-2")}>
      {ROWS.map(({ key, label, unit }) => {
        const used = usage.used[key];
        const limit = usage.limits[key];
        const pct = limit ? (used / limit) * 100 : 0;
        return (
          <div key={key} className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="text-muted-foreground">{label}</span>
              <span className={cn("font-medium tabular-nums", pct >= 100 && "text-destructive")}>
                {key === "video_hours" ? used.toFixed(1) : used}
                {unit} / {limit === null ? "∞" : `${limit}${unit ?? ""}`}
              </span>
            </div>
            <Progress value={limit === null ? 0 : pct} className={cn(pct >= 90 && "[&>div]:bg-destructive")} />
          </div>
        );
      })}
    </div>
  );
}
