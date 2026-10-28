import { forwardRef, useImperativeHandle, useRef } from "react";
import YouTube, { type YouTubeEvent, type YouTubePlayer } from "react-youtube";
import { cn } from "@/lib/utils";

export interface PlayerHandle {
  /** Jump to a moment; switches video through onRequestVideo when needed. */
  seek: (youtubeVideoId: string, seconds: number) => void;
}

interface Props {
  /** Controlled: the YouTube id currently shown. */
  videoId: string | null;
  /** Called when a seek targets a different video; the parent should update videoId. */
  onRequestVideo: (youtubeVideoId: string) => void;
  className?: string;
}

export const Player = forwardRef<PlayerHandle, Props>(({ videoId, onRequestVideo, className }, ref) => {
  const player = useRef<YouTubePlayer | null>(null);
  const pending = useRef<number | null>(null);

  useImperativeHandle(ref, () => ({
    seek(id, seconds) {
      const t = Math.max(0, seconds - 2); // start a beat early so the sentence isn't cut off
      if (id !== videoId || !player.current) {
        pending.current = t;
        player.current = null;
        onRequestVideo(id);
        return;
      }
      player.current.seekTo(t, true);
      player.current.playVideo();
    },
  }));

  const onReady = (e: YouTubeEvent) => {
    player.current = e.target;
    if (pending.current !== null) {
      e.target.seekTo(pending.current, true);
      e.target.playVideo();
      pending.current = null;
    }
  };

  return (
    <div className={cn("relative aspect-video w-full overflow-hidden rounded-xl border bg-black", className)}>
      {videoId ? (
        <YouTube
          key={videoId}
          videoId={videoId}
          onReady={onReady}
          className="absolute inset-0 h-full w-full"
          iframeClassName="h-full w-full"
          title="Video player"
          opts={{ playerVars: { rel: 0 } }}
        />
      ) : (
        <div className="grid h-full place-items-center text-sm text-white/60">Select a video</div>
      )}
    </div>
  );
});
Player.displayName = "Player";
