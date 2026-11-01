import * as Collapsible from "@radix-ui/react-collapsible";
import { AlertCircle, ArrowUp, ChevronRight, FileText, PauseCircle, SearchX, Square, ThumbsDown, ThumbsUp } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError, streamAsk } from "@/lib/api";
import type { Message } from "@/lib/types";
import { cn, fmtTime } from "@/lib/utils";
import { Button } from "../ui/button";
import { Spinner } from "../ui/primitives";
import { AnswerText, TimestampChip, type SeekFn } from "./AnswerText";

let localId = 0;
const tempId = () => `local-${++localId}`;

/** Manages one conversation's messages and the streaming answer. */
export function useAskStream(opts: {
  path: string;
  auth?: boolean;
  onChatId?: (id: string) => void;
  onError?: (err: ApiError) => void;
  onDone?: () => void;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);

  const patchLast = (fn: (m: Message) => Message) =>
    setMessages((prev) => {
      const next = [...prev];
      next[next.length - 1] = fn(next[next.length - 1]);
      return next;
    });

  const send = useCallback(
    async (question: string, extra: Record<string, unknown> = {}) => {
      const q = question.trim();
      if (!q || busy) return;
      const base = () => ({ citations: [], sources: [], not_covered: false, feedback: null });
      setMessages((prev) => [
        ...prev,
        { ...base(), id: tempId(), role: "user", content: q },
        { ...base(), id: tempId(), role: "assistant", content: "", pending: true, status: "Thinking" },
      ]);
      setBusy(true);
      abort.current = new AbortController();
      try {
        await streamAsk(
          opts.path,
          { question: q, ...extra },
          (e) => {
            switch (e.event) {
              case "meta":
                if (e.data.chat_id) opts.onChatId?.(e.data.chat_id);
                break;
              case "status":
                patchLast((m) => ({ ...m, status: e.data.text }));
                break;
              case "moments":
                patchLast((m) => ({ ...m, sources: e.data.sources }));
                break;
              case "token":
                patchLast((m) => ({ ...m, content: m.content + e.data.text }));
                break;
              case "reset":
                patchLast((m) => ({ ...m, content: "" }));
                break;
              case "final":
                patchLast((m) => ({
                  ...m,
                  id: e.data.message_id ?? m.id,
                  content: e.data.answer,
                  citations: e.data.citations,
                  sources: e.data.sources,
                  not_covered: e.data.not_covered,
                  search_only: e.data.search_only,
                  paused_reason: e.data.paused_reason,
                  resets_at: e.data.resets_at,
                  pending: false,
                }));
                break;
              case "error":
                patchLast((m) => ({ ...m, pending: false, error: e.data.message }));
                break;
            }
          },
          { auth: opts.auth, signal: abort.current.signal },
        );
        patchLast((m) => (m.pending ? { ...m, pending: false } : m));
      } catch (err) {
        const apiErr = err instanceof ApiError ? err : new ApiError(0, "Something went wrong.");
        patchLast((m) => ({ ...m, pending: false, error: apiErr.message }));
        opts.onError?.(apiErr);
      } finally {
        setBusy(false);
        opts.onDone?.();
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busy, opts.path, opts.auth],
  );

  const stop = () => {
    abort.current?.abort();
    patchLast((m) => (m.pending ? { ...m, pending: false, content: m.content || "Stopped." } : m));
    setBusy(false);
  };

  return { messages, setMessages, send, busy, stop };
}

function Sources({ message, multiVideo, onSeek }: { message: Message; multiVideo: boolean; onSeek: SeekFn }) {
  if (!message.sources.length) return null;
  return (
    <Collapsible.Root className="mt-3">
      <Collapsible.Trigger className="group inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
        <ChevronRight className="h-3.5 w-3.5 transition-transform group-data-[state=open]:rotate-90" />
        Sources ({message.sources.length})
      </Collapsible.Trigger>
      <Collapsible.Content className="mt-2 space-y-2">
        {message.sources.map((s, i) => (
          <div key={i} className="rounded-lg border bg-muted/40 p-3 text-xs">
            <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
              <FileText className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="line-clamp-1 font-medium">
                {multiVideo && `Video ${s.position}: `}
                {s.title}
              </span>
              <TimestampChip
                position={s.position}
                t={s.moment_s ?? s.start_s}
                showVideo={false}
                onSeek={onSeek}
                youtubeVideoId={s.youtube_video_id}
              />
              <span className="text-muted-foreground">
                {fmtTime(s.start_s)}–{fmtTime(s.end_s)}
                {s.chapter && ` · ${s.chapter}`}
              </span>
            </div>
            <p className="line-clamp-4 leading-relaxed text-muted-foreground">{s.text}</p>
          </div>
        ))}
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

/** Matching moments, shown while the answer is written and as the whole reply in search-only mode. */
function Moments({ message, multiVideo, onSeek }: { message: Message; multiVideo: boolean; onSeek: SeekFn }) {
  return (
    <ul className="space-y-2">
      {message.sources.map((s, i) => (
        <li key={i} className="rounded-lg border bg-muted/40 p-3 text-xs">
          <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            <TimestampChip
              position={s.position}
              t={s.moment_s ?? s.start_s}
              showVideo={multiVideo}
              onSeek={onSeek}
              youtubeVideoId={s.youtube_video_id}
            />
            <span className="line-clamp-1 font-medium">{s.chapter || s.title}</span>
          </div>
          <p className="line-clamp-3 leading-relaxed text-muted-foreground">{s.text}</p>
        </li>
      ))}
    </ul>
  );
}

function resumeTime(iso: string | null | undefined) {
  if (!iso) return "at midnight IST";
  return `at ${new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} (midnight IST)`;
}

function AssistantMessage({
  message,
  multiVideo,
  onSeek,
  onFeedback,
}: {
  message: Message;
  multiVideo: boolean;
  onSeek: SeekFn;
  onFeedback?: (m: Message, value: -1 | 1) => void;
}) {
  if (message.error) {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
        <span>{message.error}</span>
      </div>
    );
  }
  if (message.pending && !message.content) {
    return (
      <div className="space-y-3">
        {message.sources.length > 0 && (
          <div>
            <p className="mb-2 text-xs font-medium text-muted-foreground">Matching moments</p>
            <Moments message={message} multiVideo={multiVideo} onSeek={onSeek} />
          </div>
        )}
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner className="h-3.5 w-3.5" />
          <span className="animate-pulse">{message.status}…</span>
        </div>
      </div>
    );
  }
  // Search-only reply (AI answers paused), or one loaded from history without text.
  if (!message.content && !message.pending) {
    return (
      <div className="space-y-3">
        {message.search_only && (
          <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/5 p-3 text-xs">
            <PauseCircle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
            <span>
              {message.paused_reason} Search still works, and written answers return {resumeTime(message.resets_at)}.
            </span>
          </div>
        )}
        {message.sources.length ? (
          <Moments message={message} multiVideo={multiVideo} onSeek={onSeek} />
        ) : (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <SearchX className="h-4 w-4" /> No matching moments in these videos.
          </p>
        )}
      </div>
    );
  }
  return (
    <div>
      {message.not_covered && (
        <div className="mb-2 inline-flex items-center gap-1.5 rounded-md bg-warning/10 px-2 py-1 text-xs font-medium text-warning">
          <SearchX className="h-3.5 w-3.5" /> Not covered in these videos
        </div>
      )}
      <AnswerText content={message.content} citations={message.citations} multiVideo={multiVideo} onSeek={onSeek} />
      {message.pending && <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-primary/60 align-middle" />}
      {!message.pending && (
        <>
          <Sources message={message} multiVideo={multiVideo} onSeek={onSeek} />
          {onFeedback && !message.id.startsWith("local-") && (
            <div className="mt-2 flex gap-1">
              {([1, -1] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => onFeedback(message, v)}
                  aria-label={v === 1 ? "Helpful" : "Not helpful"}
                  className={cn(
                    "rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                    message.feedback === v && "bg-accent text-foreground",
                  )}
                >
                  {v === 1 ? <ThumbsUp className="h-3.5 w-3.5" /> : <ThumbsDown className="h-3.5 w-3.5" />}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function ChatPanel({
  messages,
  busy,
  onSend,
  onStop,
  onSeek,
  onFeedback,
  multiVideo,
  disabled,
  disabledReason,
  suggestions = [],
  header,
  footer,
  placeholder = "Ask anything about these videos…",
  className,
}: {
  messages: Message[];
  busy: boolean;
  onSend: (q: string) => void;
  onStop?: () => void;
  onSeek: SeekFn;
  onFeedback?: (m: Message, value: -1 | 1) => void;
  multiVideo: boolean;
  disabled?: boolean;
  disabledReason?: string;
  suggestions?: string[];
  header?: ReactNode;
  footer?: ReactNode;
  placeholder?: string;
  className?: string;
}) {
  const [input, setInput] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages]);

  const submit = (q = input) => {
    if (!q.trim() || busy || disabled) return;
    onSend(q);
    setInput("");
    if (textarea.current) textarea.current.style.height = "auto";
  };

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      {header}
      <div ref={scroller} className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4" aria-live="polite">
        {messages.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-4 py-6 text-center">
            <p className="max-w-[260px] text-sm text-muted-foreground">
              {disabled && disabledReason ? disabledReason : "Ask a question and get an answer with clickable timestamps."}
            </p>
            {!disabled && suggestions.length > 0 && (
              <div className="flex flex-col gap-2">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => submit(s)}
                    className="rounded-lg border px-3 py-2 text-left text-sm transition-colors hover:border-primary/50 hover:bg-primary/5"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {messages.map((m) =>
          m.role === "user" ? (
            <div key={m.id} className="flex justify-end">
              <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm text-primary-foreground">
                {m.content}
              </div>
            </div>
          ) : (
            <AssistantMessage key={m.id} message={m} multiVideo={multiVideo} onSeek={onSeek} onFeedback={onFeedback} />
          ),
        )}
      </div>
      <div className="border-t p-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="flex items-end gap-2 rounded-xl border bg-background p-1.5 focus-within:ring-2 focus-within:ring-ring"
        >
          <textarea
            ref={textarea}
            value={input}
            rows={1}
            disabled={disabled}
            onChange={(e) => {
              setInput(e.target.value);
              e.target.style.height = "auto";
              e.target.style.height = `${Math.min(e.target.scrollHeight, 140)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={disabled ? disabledReason || "Not available yet" : placeholder}
            aria-label="Your question"
            className="max-h-36 min-h-[36px] flex-1 resize-none bg-transparent px-2 py-2 text-sm outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
          />
          {busy && onStop ? (
            <Button type="button" size="icon" variant="secondary" onClick={onStop} aria-label="Stop">
              <Square className="fill-current" />
            </Button>
          ) : (
            <Button type="submit" size="icon" disabled={!input.trim() || busy || disabled} aria-label="Send">
              <ArrowUp />
            </Button>
          )}
        </form>
        {footer}
      </div>
    </div>
  );
}
