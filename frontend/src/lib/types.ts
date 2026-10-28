export type CollectionStatus = "queued" | "indexing" | "ready" | "partial" | "failed";
export type VideoStatus = "pending" | "processing" | "ready" | "skipped" | "failed";

export interface Chapter {
  title: string;
  start_s: number;
}

export interface Video {
  id: string;
  youtube_video_id: string;
  title: string;
  thumbnail_url: string | null;
  position: number;
  duration_s: number;
  chapters: Chapter[];
  status: VideoStatus;
  skip_reason: string | null;
}

export interface Job {
  id?: string;
  status?: string;
  stage: string;
  progress: number;
  detail: string | null;
  error: string | null;
}

export interface Collection {
  id: string;
  title: string;
  thumbnail_url: string | null;
  youtube_playlist_id: string | null;
  source_url: string;
  video_count: number;
  total_seconds: number;
  status: CollectionStatus;
  created_at: string;
  ready_count?: number;
  job?: Job | null;
}

export interface CollectionDetail extends Collection {
  videos: Video[];
  job: Job | null;
  youtube_blocked?: boolean;
}

export interface Citation {
  token: string;
  position: number;
  t: number;
  video_id: string | null;
  youtube_video_id: string | null;
  title: string | null;
}

export interface Source {
  video_id: string;
  youtube_video_id: string;
  position: number;
  title: string;
  chapter: string | null;
  start_s: number;
  end_s: number;
  text: string;
}

export interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations: Citation[];
  sources: Source[];
  not_covered: boolean;
  feedback: -1 | 1 | null;
  created_at?: string;
  // client-only
  pending?: boolean;
  status?: string;
  error?: string;
}

export interface Chat {
  id: string;
  title: string;
  created_at: string;
}

export interface SummaryContent {
  video_id: string;
  title: string;
  overview: string;
  key_takeaways: string[];
  has_youtube_chapters: boolean;
  chapters: { title: string; start_s: number; end_s: number; points: { text: string; t: number }[] }[];
}

export interface PlanLimitError {
  code: "plan_limit";
  kind: string;
  limit: number;
  plan: string;
  message: string;
}

export interface Preview {
  kind: "playlist" | "video";
  title: string;
  thumbnail_url: string | null;
  video_count: number;
  skipped_count: number;
  total_seconds: number;
  videos: { title: string; duration_s: number; thumbnail_url: string | null; skip_reason: string | null }[];
  limit_error: PlanLimitError | null;
}

type UsageKey = "playlists" | "video_hours" | "questions" | "summaries";

export interface Usage {
  plan: "free" | "pro" | "creator";
  month: string;
  email: string | null;
  name: string | null;
  waitlist_plan: "pro" | "creator" | null;
  limits: Record<UsageKey, number | null>;
  used: Record<UsageKey, number>;
}

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  created_at: string;
  last_used_at: string | null;
}
