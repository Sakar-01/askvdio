// Runs on youtube.com. Adds "Index this video" / "Index playlist", reads transcripts
// in the user's browser, and sends them to AskVdio through the background worker.
//
// Reading a transcript, in order:
//  1. the caption track the page already lists (manual captions before auto-generated)
//  2. the caption request the player itself makes (needed when YouTube requires a token)
//  3. YouTube's "Show transcript" panel, read line by line from the page
(() => {
  const MAX_PLAYLIST = 10;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------- messaging ----------
  // async + try: after an extension reload, sendMessage throws right away instead of rejecting.
  const send = async (msg) => {
    try {
      return await chrome.runtime.sendMessage(msg);
    } catch {
      return { ok: false, message: "The extension lost its connection. Reload this YouTube tab and try again." };
    }
  };

  let seq = 0;
  const pending = new Map();
  window.addEventListener("message", (e) => {
    if (e.source !== window || e.data?.source !== "askvdio-page") return;
    const resolve = pending.get(e.data.id);
    if (resolve) {
      pending.delete(e.data.id);
      resolve(e.data.result);
    }
  });
  function askPage(type, extra = {}) {
    return new Promise((resolve) => {
      const id = ++seq;
      pending.set(id, resolve);
      window.postMessage({ source: "askvdio-cs", id, type, ...extra }, location.origin);
      setTimeout(() => pending.delete(id) && resolve(null), 3000);
    });
  }

  // ---------- page ----------
  function pageInfo() {
    const url = new URL(location.href);
    const list = url.searchParams.get("list");
    const playlistId = list && !list.startsWith("RD") && list !== "WL" && list !== "LL" ? list : null; // mixes / Watch later aren't real playlists
    if (url.pathname === "/watch" && url.searchParams.get("v")) return { kind: "video", videoId: url.searchParams.get("v"), playlistId };
    if (url.pathname === "/playlist" && playlistId) return { kind: "playlist", videoId: null, playlistId };
    return { kind: "other", videoId: null, playlistId: null };
  }

  function tsToSeconds(ts) {
    const parts = ts.trim().split(":").map(Number);
    if (parts.some(Number.isNaN)) return null;
    return parts.reduce((total, p) => total * 60 + p, 0);
  }

  // ---------- transcript methods ----------
  function pickTrack(tracks) {
    const en = (t) => t.languageCode.startsWith("en");
    const manual = (t) => t.kind !== "asr";
    return tracks.find((t) => manual(t) && en(t)) || tracks.find(en) || tracks.find(manual) || tracks[0] || null;
  }

  async function fetchTrack(url) {
    try {
      const u = new URL(url, location.origin);
      u.searchParams.set("fmt", "json3");
      const res = await fetch(u.href, { credentials: "include", signal: AbortSignal.timeout(15000) });
      if (!res.ok) return [];
      const body = await res.text();
      if (!body.trim()) return [];
      return (JSON.parse(body).events || [])
        .filter((e) => e.segs)
        .map((e) => ({ start: e.tStartMs / 1000, text: e.segs.map((s) => s.utf8 || "").join("").replace(/\s+/g, " ").trim() }))
        .filter((s) => s.text);
    } catch {
      return [];
    }
  }

  async function fromPlayerRequest(videoId) {
    const matching = (urls) => (urls || []).filter((u) => new URL(u).searchParams.get("v") === videoId);
    let urls = matching(await askPage("timedtext"));
    let wasOn = null;
    if (!urls.length) {
      // Turn captions on so the player fetches them, then put the setting back.
      wasOn = await askPage("captions", { on: true });
      for (let i = 0; i < 20 && !urls.length; i++) {
        await sleep(250);
        urls = matching(await askPage("timedtext"));
      }
      if (wasOn === false) await askPage("captions", { on: false });
    }
    for (const url of urls.reverse()) {
      const segments = await fetchTrack(url);
      if (segments.length) return segments;
    }
    return [];
  }

  async function waitFor(fn, timeout) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const value = fn();
      if (value) return value;
      await sleep(200);
    }
    return null;
  }

  async function fromTranscriptPanel() {
    const ROWS = "ytd-transcript-segment-renderer, transcript-segment-view-model";
    if (!document.querySelector(ROWS)) {
      document.querySelector("#description-inline-expander #expand, ytd-text-inline-expander #expand")?.click();
      const button = await waitFor(
        () =>
          document.querySelector("ytd-video-description-transcript-section-renderer button") ||
          [...document.querySelectorAll("button")].find((b) =>
            /transcript/i.test(`${b.getAttribute("aria-label") || ""} ${b.textContent || ""}`),
          ),
        3000,
      );
      if (!button) return [];
      button.click();
      if (!(await waitFor(() => document.querySelector(ROWS), 8000))) return [];
      await sleep(600); // let the full list render
    }
    const out = [];
    for (const row of document.querySelectorAll(ROWS)) {
      const ts = row.querySelector(".segment-timestamp, [class*='imestamp']")?.textContent?.trim();
      if (!ts) continue;
      const start = tsToSeconds(ts);
      let text = row.querySelector(".segment-text, [class*='egmentText'], span[role='text']")?.textContent?.trim();
      if (!text) text = row.textContent.replace(ts, "").trim();
      if (start !== null && text) out.push({ start, text: text.replace(/\s+/g, " ") });
    }
    return out;
  }

  /** Current page's video: all three methods. */
  async function readCurrentTranscript(info, say = () => {}) {
    const track = pickTrack(info.tracks);
    if (track) {
      say("Reading transcript…");
      const segments = await fetchTrack(track.baseUrl);
      if (segments.length) return segments;
      say("Reading captions from the player…");
      const viaPlayer = await fromPlayerRequest(info.videoId);
      if (viaPlayer.length) return viaPlayer;
    }
    say("Opening YouTube's transcript panel…");
    return fromTranscriptPanel();
  }

  /** Player data for a video that isn't open (playlist import): parsed from its watch page. */
  async function fetchPlayerInfo(videoId) {
    try {
      const html = await (await fetch(`/watch?v=${videoId}`, { credentials: "include" })).text();
      const start = html.indexOf("{", html.indexOf("ytInitialPlayerResponse = "));
      if (start < 0) return null;
      let depth = 0;
      let inString = false;
      for (let i = start; i < html.length; i++) {
        const c = html[i];
        if (inString) {
          if (c === "\\") i++;
          else if (c === '"') inString = false;
        } else if (c === '"') inString = true;
        else if (c === "{") depth++;
        else if (c === "}" && --depth === 0) {
          const r = JSON.parse(html.slice(start, i + 1));
          const d = r.videoDetails || {};
          return {
            videoId: d.videoId,
            title: d.title,
            author: d.author,
            lengthSeconds: Number(d.lengthSeconds || 0),
            description: d.shortDescription || "",
            isLive: Boolean(d.isLive || d.isUpcoming),
            tracks: (r.captions?.playerCaptionsTracklistRenderer?.captionTracks || []).map((t) => ({
              baseUrl: t.baseUrl,
              languageCode: t.languageCode || "",
              kind: t.kind || "",
            })),
          };
        }
      }
    } catch {
      /* fall through */
    }
    return null;
  }

  // ---------- indexing ----------
  let job = { state: "idle" };
  const listeners = new Set();
  function setJob(next) {
    job = { ...next, url: location.href };
    listeners.forEach((fn) => fn(job));
  }

  async function connectedState() {
    setJob({ state: "working", message: "Connecting to AskVdio…" });
    const slow = setTimeout(
      () => setJob({ state: "working", message: "Still waiting for AskVdio. If its free server was asleep, this can take about a minute…" }),
      5000,
    );
    const state = await Promise.race([
      send({ type: "state" }),
      sleep(100000).then(() => ({ ok: false, message: "AskVdio didn't answer. Reload this YouTube tab and try again." })),
    ]);
    clearTimeout(slow);
    if (state?.ok === false) {
      setJob({ state: "error", message: state.message });
      return null;
    }
    if (!state?.connected) {
      setJob({ state: "error", message: "Connect the extension first: open the AskVdio popup and click Connect.", connect: true });
      return null;
    }
    if (state.usageError?.status === 401) {
      setJob({ state: "error", message: state.usageError.message, connect: true });
      return null;
    }
    if (state.usageError && [0, 502, 503, 504].includes(state.usageError.status)) {
      setJob({ state: "error", message: `${state.usageError.message} (Server: ${state.apiUrl})` });
      return null;
    }
    return state;
  }

  function checkVideo(info, state) {
    const max = state.usage?.limits.max_video_seconds ?? 7200;
    if (info.isLive) return "Live streams can be indexed after they end.";
    if (info.lengthSeconds > max + 30) return `Videos up to ${max / 3600} hours are supported on the free version.`;
    return null;
  }

  function dailyLimitReached(state) {
    const u = state.usage;
    return u && u.used.videos_added >= u.limits.videos_added
      ? `You've added ${u.limits.videos_added} videos today. Try again tomorrow.`
      : null;
  }

  // Sends the transcript; onProgress(fraction, stage) follows the server's indexing.
  function importOne(info, segments, playlist, onProgress) {
    const payload = {
      video_id: info.videoId,
      title: info.title,
      channel: info.author,
      duration_s: info.lengthSeconds || null,
      source: "extension",
      description: (info.description || "").slice(0, 10000),
      segments,
      ...(playlist ? { playlist } : {}),
    };
    return new Promise((resolve) => {
      let port;
      try {
        port = chrome.runtime.connect({ name: "import" });
      } catch {
        return resolve({ ok: false, message: "The extension was updated. Reload this YouTube tab and try again." });
      }
      let settled = false;
      port.onMessage.addListener((msg) => {
        if (msg.result) {
          settled = true;
          port.disconnect();
          resolve(msg.result);
        } else if (onProgress) {
          onProgress(msg.progress, msg.stage);
        }
      });
      port.onDisconnect.addListener(() => {
        if (!settled) resolve({ ok: false, message: "The extension was updated. Reload this YouTube tab and try again." });
      });
      port.postMessage({ payload });
    });
  }

  const pct = (fraction) => `${Math.round(fraction * 100)}%`;

  async function indexVideo() {
    const page = pageInfo();
    if (page.kind !== "video" || job.state === "working") return;
    const state = await connectedState();
    if (!state) return;
    setJob({ state: "working", message: "Reading transcript…" });
    let info = await askPage("player");
    if (info?.videoId !== page.videoId) {
      await sleep(1000); // player still switching after navigation
      info = await askPage("player");
    }
    if (info?.videoId !== page.videoId) info = await fetchPlayerInfo(page.videoId);
    if (!info) return setJob({ state: "error", message: "Couldn't read this video. Reload the page and try again." });
    const problem = checkVideo(info, state) || dailyLimitReached(state);
    if (problem) return setJob({ state: "error", message: problem });

    const segments = await readCurrentTranscript(info, (message) => setJob({ state: "working", message }));
    if (!segments.length) {
      return setJob({
        state: "error",
        message: info.tracks.length
          ? "Couldn't read this transcript. Try Paste transcript in AskVdio."
          : "This video has no transcript, so it can't be indexed.",
        paste: Boolean(info.tracks.length),
      });
    }
    setJob({ state: "working", message: "Uploading transcript…", progress: 0 });
    const result = await importOne(info, segments, null, (progress, stage) =>
      setJob({ state: "working", message: `${stage}… ${pct(progress)}`, progress }),
    );
    if (!result.ok) return setJob({ state: "error", message: result.message });
    setJob({
      state: "done",
      message: result.data.already_indexed ? "Already indexed" : "Ready",
      link: `${state.appUrl}/app/v/${result.data.collection_id}`,
    });
  }

  function playlistEntries() {
    const ids = [];
    const anchors = document.querySelectorAll(
      "ytd-playlist-video-renderer a#video-title, ytd-playlist-panel-video-renderer a#wc-endpoint",
    );
    for (const a of anchors) {
      const id = new URL(a.href, location.origin).searchParams.get("v");
      if (id && !ids.includes(id)) ids.push(id);
      if (ids.length >= MAX_PLAYLIST) break;
    }
    const title =
      document.querySelector("ytd-playlist-header-renderer #title, yt-page-header-view-model h1, ytd-playlist-panel-renderer #header-description h3")
        ?.textContent?.trim() || document.title.replace(/ - YouTube$/, "");
    return { ids, title };
  }

  async function indexPlaylist() {
    const page = pageInfo();
    if (!page.playlistId || job.state === "working") return;
    const state = await connectedState();
    if (!state) return;
    setJob({ state: "working", message: "Reading playlist…" });
    const { ids, title } = playlistEntries();
    if (!ids.length) return setJob({ state: "error", message: "Couldn't find the playlist's videos. Scroll the list into view and try again." });

    const playlist = { id: page.playlistId, title };
    let added = 0;
    let collectionId = null;
    const skipped = [];
    for (let i = 0; i < ids.length; i++) {
      const videoId = ids[i];
      setJob({ state: "working", message: `Video ${i + 1} of ${ids.length}: reading transcript…`, progress: i / ids.length });
      const current = page.kind === "video" && videoId === page.videoId;
      const info = (current && (await askPage("player"))) || (await fetchPlayerInfo(videoId));
      if (!info) {
        skipped.push(`${videoId}: couldn't read`);
        continue;
      }
      const problem = checkVideo(info, state);
      if (problem) {
        skipped.push(`${info.title}: ${problem}`);
        continue;
      }
      const track = pickTrack(info.tracks);
      let segments = current ? await readCurrentTranscript(info) : track ? await fetchTrack(track.baseUrl) : [];
      if (!segments.length) {
        skipped.push(`${info.title}: ${info.tracks.length ? "open it and click Index this video" : "no transcript"}`);
        continue;
      }
      const label = `Video ${i + 1} of ${ids.length}`;
      setJob({ state: "working", message: `${label}: uploading transcript…`, progress: i / ids.length });
      const result = await importOne(info, segments, playlist, (progress, stage) =>
        setJob({
          state: "working",
          message: `${label}: ${stage.toLowerCase()}… ${pct(progress)}`,
          progress: (i + progress) / ids.length,
        }),
      );
      segments = null;
      if (!result.ok) {
        if (result.code === "daily_video_limit" || result.code === "playlist_full" || result.status === 401) {
          skipped.push(result.message);
          break;
        }
        skipped.push(`${info.title}: ${result.message}`);
        continue;
      }
      collectionId = result.data.collection_id;
      if (!result.data.already_indexed) added++;
    }
    if (!collectionId) {
      return setJob({ state: "error", message: skipped[skipped.length - 1] || "None of these videos could be indexed." });
    }
    setJob({
      state: "done",
      message: `Ready: ${added} new video${added === 1 ? "" : "s"}${skipped.length ? `, ${skipped.length} skipped` : ""}`,
      details: skipped,
      link: `${state.appUrl}/app/v/${collectionId}`,
    });
  }

  // ---------- on-page button ----------
  const host = document.createElement("div");
  host.id = "askvdio-root";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `
    <style>
      :host { all: initial; }
      .wrap { position: fixed; right: 24px; bottom: 24px; z-index: 2147483000; display: flex; flex-direction: column;
              align-items: flex-end; gap: 8px; font: 500 13px/1.3 Roboto, Arial, sans-serif; }
      .row { display: flex; gap: 6px; align-items: center; }
      button, a.btn { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; padding: 9px 14px;
              border-radius: 999px; background: #4f46e5; color: #fff; box-shadow: 0 4px 14px rgba(0,0,0,.25); }
      button.secondary { background: #fff; color: #1f2937; }
      button.close { padding: 6px 9px; background: rgba(0,0,0,.6); }
      button:hover, a.btn:hover { filter: brightness(1.08); }
      .card { max-width: 320px; padding: 10px 12px; border-radius: 12px; background: #fff; color: #1f2937;
              box-shadow: 0 6px 24px rgba(0,0,0,.25); }
      .card.error { border-left: 3px solid #dc2626; }
      .card.done { border-left: 3px solid #16a34a; }
      .card a { color: #4f46e5; font-weight: 600; }
      .muted { color: #6b7280; font-size: 12px; margin-top: 4px; }
      .bar { height: 3px; margin-top: 8px; background: #e5e7eb; border-radius: 3px; overflow: hidden; }
      .bar > div { height: 100%; background: #4f46e5; transition: width .3s; }
      .logo { width: 14px; height: 14px; }
      [hidden] { display: none !important; }
    </style>
    <div class="wrap">
      <div class="card" id="card" hidden></div>
      <div class="row" id="buttons">
        <button class="close" id="close" title="Hide until next video">✕</button>
        <button class="secondary" id="playlist" hidden>Index playlist</button>
        <button id="video">
          <svg class="logo" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
          Index this video
        </button>
      </div>
    </div>`;
  const $ = (id) => root.getElementById(id);
  let hiddenFor = null;

  function render() {
    const page = pageInfo();
    const visible = page.kind !== "other" && hiddenFor !== location.href;
    if (visible && !host.isConnected) document.documentElement.appendChild(host);
    host.hidden = !visible;
    $("video").hidden = page.kind !== "video";
    $("playlist").hidden = !page.playlistId;
    $("playlist").textContent = `Index playlist (up to ${MAX_PLAYLIST})`;
    const working = job.state === "working";
    $("video").toggleAttribute("disabled", working);
    $("playlist").toggleAttribute("disabled", working);

    const card = $("card");
    const show = job.state !== "idle" && job.url === location.href;
    card.hidden = !show;
    if (!show) return;
    card.className = `card ${job.state}`;
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
    let html = esc(job.message || "");
    if (job.link) html += ` · <a href="${esc(job.link)}" target="_blank" rel="noopener">View video and chat in AskVdio</a>`;
    if (job.details?.length) html += `<div class="muted">${job.details.slice(0, 4).map(esc).join("<br>")}</div>`;
    if (job.state === "working" && job.progress !== undefined) {
      html += `<div class="bar"><div style="width:${Math.round(job.progress * 100)}%"></div></div>`;
    }
    card.innerHTML = html;
  }

  $("video").addEventListener("click", indexVideo);
  $("playlist").addEventListener("click", indexPlaylist);
  $("close").addEventListener("click", () => {
    hiddenFor = location.href;
    render();
  });
  listeners.add(render);

  // YouTube is a single-page app: re-render on its navigation event, with a URL poll as backup.
  let lastUrl = location.href;
  const onNavigate = () => {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    if (job.state !== "working") job = { state: "idle" };
    render();
  };
  document.addEventListener("yt-navigate-finish", onNavigate);
  setInterval(onNavigate, 1000);
  render();

  // ---------- popup ----------
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "page-info") {
      const page = pageInfo();
      sendResponse({ ...page, title: document.title.replace(/ - YouTube$/, ""), job: job.url === location.href ? job : { state: "idle" } });
    } else if (msg?.type === "index-video") {
      indexVideo();
      sendResponse({ ok: true });
    } else if (msg?.type === "index-playlist") {
      indexPlaylist();
      sendResponse({ ok: true });
    }
  });
})();
