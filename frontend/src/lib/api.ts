import { supabase } from "./supabase";
import type {
  ApiKey,
  Chat,
  Collection,
  CollectionDetail,
  DemoPlaylist,
  GuestUsage,
  ImportResult,
  Message,
  ParsedTranscript,
  SummaryContent,
  Usage,
} from "./types";

export const API_URL =
  (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") || "http://localhost:8000";

const OFFLINE = "Can't reach the server. It may be waking up, so try again in a few seconds.";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public detail?: unknown,
  ) {
    super(message);
  }
}

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function toError(res: Response): Promise<ApiError> {
  let detail: unknown;
  try {
    detail = (await res.json()).detail;
  } catch {
    /* not json */
  }
  const message =
    typeof detail === "string"
      ? detail
      : (detail as { message?: string } | undefined)?.message ||
        (res.status === 401 ? "Please log in again." : `Request failed (${res.status})`);
  return new ApiError(res.status, message, detail);
}

async function request<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(auth ? await authHeaders() : {}),
        ...(init.headers || {}),
      },
    });
  } catch {
    throw new ApiError(0, OFFLINE);
  }
  if (!res.ok) throw await toError(res);
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const api = {
  collections: () => request<Collection[]>("/collections"),
  collection: (id: string) => request<CollectionDetail>(`/collections/${id}`),
  deleteCollection: (id: string) => request<void>(`/collections/${id}`, { method: "DELETE" }),
  parseTranscript: (text: string) =>
    request<ParsedTranscript>("/videos/parse-transcript", { method: "POST", body: JSON.stringify({ text }) }),
  importVideo: (body: {
    video_id: string;
    title?: string;
    segments: { start: number; text: string }[];
    source: "paste" | "extension";
  }) => request<ImportResult>("/videos/import", { method: "POST", body: JSON.stringify(body) }),
  chats: (collectionId: string) => request<Chat[]>(`/collections/${collectionId}/chats`),
  messages: (chatId: string) => request<Message[]>(`/chats/${chatId}/messages`),
  deleteChat: (chatId: string) => request<void>(`/chats/${chatId}`, { method: "DELETE" }),
  feedback: (messageId: string, value: -1 | 0 | 1) =>
    request<{ ok: boolean }>(`/messages/${messageId}/feedback`, {
      method: "POST",
      body: JSON.stringify({ value }),
    }),
  summary: (videoId: string, generate = true) =>
    request<{ cached: boolean; summary: SummaryContent | null }>(
      `/videos/${videoId}/summary?generate=${generate}`,
    ),
  usage: () => request<Usage>("/me/usage"),
  apiKeys: () => request<ApiKey[]>("/me/api-keys"),
  createApiKey: (name: string) =>
    request<ApiKey & { key: string }>("/me/api-keys", { method: "POST", body: JSON.stringify({ name }) }),
  revokeApiKey: (id: string) => request<void>(`/me/api-keys/${id}`, { method: "DELETE" }),
  health: () => request<{ status: string }>("/health", {}, false),
  // Demo library: no login needed. Sends the token when signed in so answers count to the account.
  demoLibrary: () => request<DemoPlaylist[]>("/demo", {}, false),
  demoCollection: (id: string) => request<CollectionDetail>(`/demo/${id}`, {}, false),
  demoUsage: () => request<GuestUsage>("/demo/usage/today"),
  demoSummary: (videoId: string) =>
    request<{ cached: boolean; summary: SummaryContent | null }>(`/demo/videos/${videoId}/summary`, {}, false),
};

export type FinalData = Pick<Message, "citations" | "sources" | "not_covered"> & {
  answer: string;
  message_id: string | null;
  latency_ms: number;
  search_only: boolean;
  paused_reason: string | null;
  resets_at: string | null;
};

export type AskEvent =
  | { event: "meta"; data: { chat_id: string | null } }
  | { event: "status"; data: { stage: string; text: string } }
  | { event: "moments"; data: { sources: Message["sources"] } }
  | { event: "token"; data: { text: string } }
  | { event: "reset"; data: { reason: string } }
  | { event: "final"; data: FinalData }
  | { event: "error"; data: { message: string } };

/** POST + Server-Sent Events (EventSource can't send a body or an auth header). */
export async function streamAsk(
  path: string,
  body: Record<string, unknown>,
  onEvent: (e: AskEvent) => void,
  opts: { auth?: boolean; signal?: AbortSignal } = {},
) {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        ...(opts.auth === false ? {} : await authHeaders()),
      },
      body: JSON.stringify(body),
      signal: opts.signal,
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") return;
    throw new ApiError(0, OFFLINE);
  }
  if (!res.ok || !res.body) throw await toError(res);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
    let idx;
    while ((idx = buffer.indexOf("\n\n")) !== -1) {
      const raw = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of raw.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      }
      if (!data.length) continue; // keep-alive ping
      try {
        onEvent({ event, data: JSON.parse(data.join("\n")) } as AskEvent);
      } catch {
        /* ignore malformed event */
      }
    }
  }
}
