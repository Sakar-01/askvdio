import type { Usage } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Progress } from "../ui/primitives";

const ROWS: { key: keyof Usage["used"]; label: string }[] = [
  { key: "videos_added", label: "Videos added today" },
  { key: "ai_answers", label: "AI answers today" },
];

export function UsageMeter({ usage, compact = false }: { usage: Usage; compact?: boolean }) {
  return (
    <div className={cn("grid gap-4", compact ? "sm:grid-cols-2" : "sm:grid-cols-2")}>
      {ROWS.map(({ key, label }) => {
        const used = usage.used[key];
        const limit = usage.limits[key];
        const pct = (used / limit) * 100;
        return (
          <div key={key} className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="text-muted-foreground">{label}</span>
              <span className={cn("font-medium tabular-nums", pct >= 100 && "text-destructive")}>
                {used} of {limit}
              </span>
            </div>
            <Progress value={pct} className={cn(pct >= 80 && "[&>div]:bg-destructive")} />
          </div>
        );
      })}
    </div>
  );
}
