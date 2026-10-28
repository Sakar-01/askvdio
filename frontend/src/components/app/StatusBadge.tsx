import { Badge } from "../ui/primitives";
import type { CollectionStatus } from "@/lib/types";

const MAP: Record<CollectionStatus, { label: string; variant: "success" | "default" | "warning" | "destructive" | "secondary" }> = {
  ready: { label: "Ready", variant: "success" },
  partial: { label: "Ready · some skipped", variant: "warning" },
  indexing: { label: "Indexing", variant: "default" },
  queued: { label: "Queued", variant: "secondary" },
  failed: { label: "Failed", variant: "destructive" },
};

export function StatusBadge({ status }: { status: CollectionStatus }) {
  const s = MAP[status];
  return (
    <Badge variant={s.variant}>
      {status === "indexing" && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />}
      {s.label}
    </Badge>
  );
}

export const STAGE_LABEL: Record<string, string> = {
  queued: "Waiting in queue",
  fetching: "Fetching captions",
  chunking: "Chunking transcript",
  embedding: "Embedding",
  ready: "Ready",
  failed: "Failed",
};
