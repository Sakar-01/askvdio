import { Hourglass } from "lucide-react";
import { cn, fmtTimeLeft } from "@/lib/utils";
import { Badge } from "../ui/primitives";

/** Videos users add are deleted 2 days after indexing; demo collections never expire. */
export function ExpiryBadge({ expiresAt, className }: { expiresAt: string | null; className?: string }) {
  if (!expiresAt) return null;
  const left = fmtTimeLeft(expiresAt);
  const soon = new Date(expiresAt).getTime() - Date.now() < 6 * 3600_000;
  return (
    <Badge
      variant={soon ? "warning" : "secondary"}
      className={cn("backdrop-blur", className)}
      title={`Deleted on ${new Date(expiresAt).toLocaleString()}`}
    >
      <Hourglass className="h-3 w-3" />
      {left ? `Expires in ${left}` : "Expired"}
    </Badge>
  );
}
