import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { supabase, supabaseConfigured } from "./supabase";

/**
 * Invalidate the given queries whenever indexing rows change. Supabase Realtime
 * pushes changes to jobs/videos/collections (RLS limits it to the user's rows);
 * callers also poll while indexing so progress still moves if Realtime is off.
 */
export function useIndexingRealtime(queryKeys: unknown[][], collectionId?: string, enabled = true) {
  const qc = useQueryClient();
  const keyString = JSON.stringify(queryKeys);

  useEffect(() => {
    if (!enabled || !supabaseConfigured) return;
    const filter = collectionId ? `collection_id=eq.${collectionId}` : undefined;
    const invalidate = () => queryKeys.forEach((queryKey) => qc.invalidateQueries({ queryKey }));
    const channel = supabase
      .channel(`indexing-${collectionId ?? "all"}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "jobs", filter }, invalidate)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "videos", filter }, invalidate)
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyString, collectionId, enabled, qc]);
}
