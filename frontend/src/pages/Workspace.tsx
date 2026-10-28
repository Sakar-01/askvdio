import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, History, MessageSquare, Plus, RotateCw, Sparkles, Trash2, Video as VideoIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { toast } from "sonner";
import type { SeekFn } from "@/components/app/AnswerText";
import { ChatPanel, useAskStream } from "@/components/app/ChatPanel";
import { Player, type PlayerHandle } from "@/components/app/Player";
import { STAGE_LABEL, StatusBadge } from "@/components/app/StatusBadge";
import { SummaryView } from "@/components/app/SummaryView";
import { VideoList } from "@/components/app/VideoList";
import { YoutubeBlockedNotice } from "@/components/app/YoutubeBlockedNotice";
import { Button } from "@/components/ui/button";
import { Progress, Skeleton, Spinner } from "@/components/ui/primitives";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/radix";
import { api, ApiError } from "@/lib/api";
import { useIndexingRealtime } from "@/lib/realtime";
import type { Message, Video } from "@/lib/types";
import { cn, fmtHours } from "@/lib/utils";

function useIsDesktop() {
  const query = "(min-width: 1024px)";
  const [match, setMatch] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatch(mql.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return match;
}

const SUGGESTIONS_MULTI = ["Summarize video 1", "Where is the main idea first explained?", "What are the key takeaways?"];
const SUGGESTIONS_SINGLE = ["Summarize this video", "What is the main argument?", "Where are examples given?"];

export default function Workspace() {
  const { id = "" } = useParams();
  const qc = useQueryClient();
  const isDesktop = useIsDesktop();
  const playerRef = useRef<PlayerHandle>(null);

  const collection = useQuery({
    queryKey: ["collection", id],
    queryFn: () => api.collection(id),
    refetchInterval: (q) => {
      const s = q.state.data?.status;
      return s === "queued" || s === "indexing" ? 4000 : false;
    },
  });
  const data = collection.data;
  const indexing = data?.status === "queued" || data?.status === "indexing";
  useIndexingRealtime([["collection", id]], id, indexing);

  // When indexing finishes, refresh the dashboard list too.
  const prevStatus = useRef(data?.status);
  useEffect(() => {
    if (prevStatus.current && prevStatus.current !== data?.status) {
      qc.invalidateQueries({ queryKey: ["collections"] });
      if (data?.status === "ready" || data?.status === "partial") toast.success("Indexing finished. Ask away!");
    }
    prevStatus.current = data?.status;
  }, [data?.status, qc]);

  const videos = useMemo(() => data?.videos ?? [], [data]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [playerVideo, setPlayerVideo] = useState<string | null>(null);
  const selected = videos.find((v) => v.id === selectedId) ?? null;

  useEffect(() => {
    if (!selectedId && videos.length) {
      const first = videos.find((v) => v.status === "ready") ?? videos[0];
      setSelectedId(first.id);
      setPlayerVideo(first.youtube_video_id);
    }
  }, [videos, selectedId]);

  const selectVideo = (v: Video) => {
    setSelectedId(v.id);
    setPlayerVideo(v.youtube_video_id);
  };

  const onSeek: SeekFn = useCallback(
    (position, t, ytId) => {
      const v = videos.find((x) => (ytId ? x.youtube_video_id === ytId : x.position === position));
      if (!v) return;
      setSelectedId(v.id);
      playerRef.current?.seek(v.youtube_video_id, t);
    },
    [videos],
  );

  // ----- chats -----
  const [chatId, setChatId] = useState<string | null>(null);
  const chats = useQuery({ queryKey: ["chats", id], queryFn: () => api.chats(id) });
  const ask = useAskStream({
    path: `/collections/${id}/ask`,
    onChatId: (cid) => {
      setChatId(cid);
      qc.invalidateQueries({ queryKey: ["chats", id] });
      qc.invalidateQueries({ queryKey: ["usage"] });
    },
  });

  const openChat = async (cid: string) => {
    setChatId(cid);
    try {
      ask.setMessages(await api.messages(cid));
    } catch (e) {
      toast.error((e as ApiError).message);
    }
  };
  const newChat = () => {
    setChatId(null);
    ask.setMessages([]);
  };
  const deleteChat = useMutation({
    mutationFn: api.deleteChat,
    onSuccess: (_d, cid) => {
      if (cid === chatId) newChat();
      qc.invalidateQueries({ queryKey: ["chats", id] });
    },
  });

  const onFeedback = async (m: Message, value: -1 | 1) => {
    const next = m.feedback === value ? 0 : value;
    ask.setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, feedback: next || null } : x)));
    try {
      await api.feedback(m.id, next);
    } catch {
      toast.error("Couldn't save feedback");
    }
  };

  const retry = useMutation({
    mutationFn: () => api.retryCollection(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["collection", id] }),
    onError: (e: ApiError) => toast.error(e.message),
  });

  if (collection.isLoading) {
    return (
      <div className="grid gap-4 p-6 lg:grid-cols-[280px_1fr_380px]">
        <Skeleton className="h-96" />
        <Skeleton className="aspect-video" />
        <Skeleton className="h-96" />
      </div>
    );
  }
  if (collection.isError || !data) {
    return (
      <div className="mx-auto max-w-md p-10 text-center">
        <p className="text-sm text-destructive">{(collection.error as ApiError)?.message ?? "Not found"}</p>
        <Button variant="link" asChild>
          <Link to="/app">Back to collections</Link>
        </Button>
      </div>
    );
  }

  const readyCount = videos.filter((v) => v.status === "ready").length;
  const failedCount = videos.filter((v) => v.status === "failed").length;
  const canAsk = readyCount > 0;
  const multiVideo = videos.length > 1;
  const job = data.job;

  const chatHeader = (
    <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b px-3">
      <div className="flex min-w-0 items-center gap-2 text-sm font-medium">
        <MessageSquare className="h-4 w-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{chatId ? chats.data?.find((c) => c.id === chatId)?.title ?? "Chat" : "New chat"}</span>
      </div>
      <div className="flex items-center gap-1">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Chat history">
              <History />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-80 w-72 overflow-y-auto">
            {chats.data?.length ? (
              chats.data.map((c) => (
                <DropdownMenuItem key={c.id} onSelect={() => openChat(c.id)} className="group justify-between">
                  <span className={cn("truncate", c.id === chatId && "font-semibold")}>{c.title}</span>
                  <button
                    type="button"
                    aria-label="Delete chat"
                    className="opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteChat.mutate(c.id);
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </DropdownMenuItem>
              ))
            ) : (
              <p className="px-2 py-3 text-center text-xs text-muted-foreground">No previous chats</p>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={newChat}>
              <Plus /> New chat
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={newChat} aria-label="New chat">
          <Plus />
        </Button>
      </div>
    </div>
  );

  const chat = (
    <ChatPanel
      className="h-full"
      header={chatHeader}
      messages={ask.messages}
      busy={ask.busy}
      onSend={(q) => ask.send(q, { chat_id: chatId, video_id: selectedId })}
      onStop={ask.stop}
      onSeek={onSeek}
      onFeedback={onFeedback}
      multiVideo={multiVideo}
      disabled={!canAsk}
      disabledReason="You can ask questions as soon as the first video is indexed."
      suggestions={multiVideo ? SUGGESTIONS_MULTI : SUGGESTIONS_SINGLE}
      placeholder={multiVideo ? `Ask across ${readyCount} videos…` : "Ask about this video…"}
    />
  );
  const summary = <SummaryView video={selected} onSeek={onSeek} />;
  const list = <VideoList videos={videos} selectedId={selectedId} onSelect={selectVideo} onSeekChapter={(v, t) => onSeek(v.position, t, v.youtube_video_id)} />;

  return (
    <div className="flex h-full flex-col">
      {/* header */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2.5">
        <Button variant="ghost" size="icon" className="h-8 w-8" asChild>
          <Link to="/app" aria-label="Back to collections">
            <ArrowLeft />
          </Link>
        </Button>
        <h1 className="line-clamp-1 min-w-0 flex-1 font-semibold">{data.title}</h1>
        <span className="text-xs text-muted-foreground">
          {readyCount}/{videos.length} videos · {fmtHours(data.total_seconds)}
        </span>
        <StatusBadge status={data.status} />
      </div>

      {indexing && (
        <div className="shrink-0 border-b bg-primary/[0.03] px-4 py-2.5">
          <div className="flex items-center gap-3 text-sm">
            <Spinner className="h-3.5 w-3.5 text-primary" />
            <span className="font-medium">{STAGE_LABEL[job?.stage ?? "queued"] ?? job?.stage}</span>
            <span className="line-clamp-1 flex-1 text-muted-foreground">{job?.detail}</span>
            <span className="font-mono text-xs tabular-nums">{job?.progress ?? 0}%</span>
          </div>
          <Progress value={job?.progress ?? 0} className="mt-2" />
        </div>
      )}

      {data.youtube_blocked && !indexing && (
        <YoutubeBlockedNotice onRetry={() => retry.mutate()} retrying={retry.isPending} />
      )}

      {(data.status === "failed" || failedCount > 0) && !indexing && !data.youtube_blocked && (
        <div className="flex shrink-0 flex-wrap items-center gap-3 border-b bg-destructive/5 px-4 py-2.5 text-sm">
          <AlertTriangle className="h-4 w-4 text-destructive" />
          <span className="flex-1">
            {data.status === "failed"
              ? job?.error || "Indexing failed."
              : `${failedCount} video${failedCount > 1 ? "s" : ""} failed to index (often a temporary YouTube block).`}
          </span>
          {failedCount > 0 && (
            <Button size="sm" variant="outline" onClick={() => retry.mutate()} disabled={retry.isPending}>
              <RotateCw /> Retry failed
            </Button>
          )}
        </div>
      )}

      {isDesktop ? (
        <div className="grid min-h-0 flex-1 grid-cols-[280px_1fr_400px]">
          <aside className="min-h-0 overflow-y-auto border-r">{list}</aside>
          <section className="min-h-0 overflow-y-auto p-5">
            <Player ref={playerRef} videoId={playerVideo} onRequestVideo={setPlayerVideo} />
            {selected && (
              <h2 className="mt-4 line-clamp-2 text-lg font-semibold tracking-tight">
                {multiVideo && <span className="mr-2 text-muted-foreground">Video {selected.position}</span>}
                {selected.title}
              </h2>
            )}
            <div className="mt-5">
              <div className="mb-4 flex items-center gap-2 text-sm font-semibold">
                <Sparkles className="h-4 w-4 text-primary" /> Summary
              </div>
              {summary}
            </div>
          </section>
          <aside className="min-h-0 border-l">{chat}</aside>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="shrink-0 p-3">
            <Player ref={playerRef} videoId={playerVideo} onRequestVideo={setPlayerVideo} />
          </div>
          <Tabs defaultValue="chat" className="flex min-h-0 flex-1 flex-col">
            <TabsList className="mx-3 grid grid-cols-3">
              <TabsTrigger value="chat">
                <MessageSquare /> Chat
              </TabsTrigger>
              <TabsTrigger value="summary">
                <Sparkles /> Summary
              </TabsTrigger>
              <TabsTrigger value="videos">
                <VideoIcon /> Videos
              </TabsTrigger>
            </TabsList>
            <TabsContent value="chat" className="min-h-0 flex-1 data-[state=active]:flex data-[state=active]:flex-col">
              {chat}
            </TabsContent>
            <TabsContent value="summary" className="min-h-0 flex-1 overflow-y-auto p-4">
              {summary}
            </TabsContent>
            <TabsContent value="videos" className="min-h-0 flex-1 overflow-y-auto">
              {list}
            </TabsContent>
          </Tabs>
        </div>
      )}
    </div>
  );
}
