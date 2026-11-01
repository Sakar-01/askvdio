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
  status: "ready";
  source: "extension" | "paste" | "demo";
}

export interface Collection {
  id: string;
  title: string;
  thumbnail_url: string | null;
  youtube_playlist_id: string | null;
  source_url: string | null;
  video_count: number;
  total_seconds: number;
  created_at: string;
  /** null for the demo library, which never expires */
  expires_at: string | null;
}

export interface CollectionDetail extends Collection {
  videos: Video[];
  is_demo?: boolean;
  example_questions?: string[];
}

export interface DemoPlaylist {
  id: string;
  title: string;
  thumbnail_url: string | null;
  source_url: string | null;
  video_count: number;
  total_seconds: number;
  example_questions: string[];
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
  /** best-matching line inside the range (older messages don't have it) */
  moment_s?: number;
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
  /** AI answers were paused, so only matching moments are shown */
  search_only?: boolean;
  paused_reason?: string | null;
  resets_at?: string | null;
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

export interface Usage {
  day: string;
  resets_at: string;
  email: string | null;
  name: string | null;
  limits: {
    videos_added: number;
    ai_answers: number;
    max_video_seconds: number;
    playlist_max_videos: number;
    video_ttl_days: number;
  };
  used: { videos_added: number; ai_answers: number };
  /** the shared daily AI cap was reached; answers are search-only for everyone */
  ai_paused: boolean;
}

export interface GuestUsage {
  ai_answers: number;
  limit: number;
  ai_paused: boolean;
  resets_at: string;
}

export interface ParsedTranscript {
  segments: { start: number; text: string }[];
  count: number;
  duration_s: number;
}

export interface ImportResult {
  collection_id: string;
  video_id: string;
  title: string;
  duration_s: number;
  expires_at: string;
  already_indexed: boolean;
  chunks: number | null;
}

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  created_at: string;
  last_used_at: string | null;
}
