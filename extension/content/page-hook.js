// Runs in YouTube's own page context (world: MAIN), because the player data and the
// player's caption requests aren't visible to the isolated content script.
//  - "player": the current video's details and caption track list
//  - "timedtext": caption URLs the player itself requested (they carry the extra token
//    YouTube now requires, so they work when the plain track URL returns nothing)
//  - "captions": switch the player's CC on/off to make it request captions
(() => {
  const captured = [];

  const remember = (url) => {
    try {
      const u = new URL(url, location.href);
      if (u.pathname.endsWith("/api/timedtext")) {
        captured.push(u.href);
        if (captured.length > 30) captured.shift();
      }
    } catch {
      /* not a URL */
    }
  };

  const originalFetch = window.fetch;
  window.fetch = function (input, init) {
    remember(typeof input === "string" ? input : input?.url);
    return originalFetch.call(this, input, init);
  };
  const originalOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    remember(String(url));
    return originalOpen.call(this, method, url, ...rest);
  };

  function playerInfo() {
    const player = document.getElementById("movie_player");
    const response = player?.getPlayerResponse?.() || window.ytInitialPlayerResponse;
    if (!response?.videoDetails) return null;
    const d = response.videoDetails;
    const tracks = response.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    return {
      videoId: d.videoId,
      title: d.title,
      author: d.author,
      lengthSeconds: Number(d.lengthSeconds || 0),
      description: d.shortDescription || "",
      isLive: Boolean(d.isLive || d.isUpcoming),
      tracks: tracks.map((t) => ({
        baseUrl: t.baseUrl,
        languageCode: t.languageCode || "",
        kind: t.kind || "",
      })),
    };
  }

  function setCaptions(on) {
    const button = document.querySelector(".ytp-subtitles-button");
    if (!button) return null;
    const wasOn = button.getAttribute("aria-pressed") === "true";
    if (wasOn !== on) button.click();
    return wasOn;
  }

  window.addEventListener("message", (e) => {
    if (e.source !== window || e.data?.source !== "askvdio-cs") return;
    const { id, type } = e.data;
    let result = null;
    try {
      if (type === "player") result = playerInfo();
      else if (type === "timedtext") result = captured.slice();
      else if (type === "captions") result = setCaptions(Boolean(e.data.on));
    } catch (err) {
      result = { error: String(err) };
    }
    window.postMessage({ source: "askvdio-page", id, result }, location.origin);
  });
})();
