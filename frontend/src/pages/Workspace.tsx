import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, History, MessageSquare, Plus, Sparkles, Trash2, Video as VideoIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { toast } from "sonner";
import type { SeekFn } from "@/components/app/AnswerText";
import { ChatPanel, useAskStream } from "@/components/app/ChatPanel";
import { ExpiryBadge } from "@/components/app/ExpiryBadge";
import { Player, type PlayerHandle } from "@/components/app/Player";
import { SummaryView } from "@/components/app/SummaryView";
import { VideoList } from "@/components/app/VideoList";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/primitives";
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
import type { CollectionDetail, Message, Video } from "@/lib/types";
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

/**
 * Left: video list and chapters. Centre: player and summary. Right: chat.
 * demo=true is the no-login demo library: no chat history, cached summaries only.
 */
export function WorkspaceView({
  data,
  demo = false,
  back,
  chatFooter,
  onAsked,
}: {
  data: CollectionDetail;
  demo?: boolean;
  back?: ReactNode;
  chatFooter?: ReactNode;
  onAsked?: () => void;
}) {
  const id = data.id;
  const qc = useQueryClient();
  const isDesktop = useIsDesktop();
  const playerRef = useRef<PlayerHandle>(null);

  const videos = useMemo(() => data.videos, [data]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [playerVideo, setPlayerVideo] = useState<string | null>(null);
  const selected = videos.find((v) => v.id === selectedId) ?? null;

  useEffect(() => {
    if (videos.length && !videos.some((v) => v.id === selectedId)) {
      setSelectedId(videos[0].id);
      setPlayerVideo(videos[0].youtube_video_id);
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

  // ----- chats (signed-in only) -----
  const [chatId, setChatId] = useState<string | null>(null);
  const chats = useQuery({ queryKey: ["chats", id], queryFn: () => api.chats(id), enabled: !demo });
  const ask = useAskStream({
    path: demo ? `/demo/${id}/ask` : `/collections/${id}/ask`,
    onChatId: (cid) => {
      setChatId(cid);
      qc.invalidateQueries({ queryKey: ["chats", id] });
    },
    onDone: () => {
      qc.invalidateQueries({ queryKey: ["usage"] });
      qc.invalidateQueries({ queryKey: ["demo-usage"] });
      onAsked?.();
    },
  });

  // A different collection (e.g. switching demo playlists) starts a fresh conversation.
  const { setMessages } = ask;
  useEffect(() => {
    setChatId(null);
    setMessages([]);
  }, [id, setMessages]);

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

  const multiVideo = videos.length > 1;
  const examples = data.example_questions?.length ? data.example_questions : multiVideo ? SUGGESTIONS_MULTI : SUGGESTIONS_SINGLE;

  const chatHeader = demo ? undefined : (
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
            <p className="px-2 pb-1 text-[11px] text-muted-foreground">Chats are kept for 2 days.</p>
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
      footer={chatFooter}
      messages={ask.messages}
      busy={ask.busy}
      onSend={(q) => ask.send(q, demo ? { video_id: selectedId } : { chat_id: chatId, video_id: selectedId })}
      onStop={ask.stop}
      onSeek={onSeek}
      onFeedback={demo ? undefined : onFeedback}
      multiVideo={multiVideo}
      suggestions={examples}
      placeholder={multiVideo ? `Ask across ${videos.length} videos…` : "Ask about this video…"}
    />
  );
  const summary = <SummaryView video={selected} onSeek={onSeek} demo={demo} />;
  const list = (
    <VideoList
      videos={videos}
      selectedId={selectedId}
      onSelect={selectVideo}
      onSeekChapter={(v, t) => onSeek(v.position, t, v.youtube_video_id)}
    />
  );

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2.5">
        {back}
        <h1 className="line-clamp-1 min-w-0 flex-1 font-semibold">{data.title}</h1>
        <span className="text-xs text-muted-foreground">
          {videos.length} video{videos.length !== 1 && "s"} · {fmtHours(data.total_seconds)}
        </span>
        <ExpiryBadge expiresAt={data.expires_at} />
      </div>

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

export default function Workspace() {
  const { id = "" } = useParams();
  const collection = useQuery({ queryKey: ["collection", id], queryFn: () => api.collection(id) });

  if (collection.isLoading) {
    return (
      <div className="grid gap-4 p-6 lg:grid-cols-[280px_1fr_380px]">
        <Skeleton className="h-96" />
        <Skeleton className="aspect-video" />
        <Skeleton className="h-96" />
      </div>
    );
  }
  if (collection.isError || !collection.data) {
    return (
      <div className="mx-auto max-w-md p-10 text-center">
        <p className="text-sm text-muted-foreground">{(collection.error as ApiError)?.message ?? "Not found"}</p>
        <p className="mt-1 text-xs text-muted-foreground">Videos are kept for 2 days. You can re-index it in one click.</p>
        <Button variant="link" asChild>
          <Link to="/app">Back to library</Link>
        </Button>
      </div>
    );
  }
  return (
    <WorkspaceView
      data={collection.data}
      back={
        <Button variant="ghost" size="icon" className="h-8 w-8" asChild>
          <Link to="/app" aria-label="Back to library">
            <ArrowLeft />
          </Link>
        </Button>
      }
    />
  );
}
