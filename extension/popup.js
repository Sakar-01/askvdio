// Popup: sign-in state, Index this video / playlist (run by the YouTube tab's content
// script), progress, "Open in AskVdio", and today's usage.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

let state = null;
let tabId = null;

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function pageInfo() {
  if (tabId === null) return null;
  try {
    return await chrome.tabs.sendMessage(tabId, { type: "page-info" });
  } catch {
    return null; // not a YouTube tab, or it was open before the extension loaded
  }
}

function renderUsage(usage) {
  const section = $("usage");
  section.hidden = !usage;
  if (!usage) return;
  const row = (label, used, limit) => `
    <div class="meter"><span class="muted">${label}</span><span>${used} of ${limit}</span></div>
    <div class="bar"><div style="width:${Math.min(100, (used / limit) * 100)}%"></div></div>`;
  section.innerHTML =
    row("Videos added today", usage.used.videos_added, usage.limits.videos_added) +
    row("AI answers today", usage.used.ai_answers, usage.limits.ai_answers) +
    `<p class="muted">Videos are kept for ${usage.limits.video_ttl_days} days.</p>`;
}

function renderJob(job) {
  const box = $("job");
  box.hidden = !job || job.state === "idle";
  if (box.hidden) return;
  box.className = `job ${job.state}`;
  let html = esc(job.message || "");
  if (job.state === "working" && job.progress !== undefined) html += ` (${Math.round(job.progress * 100)}%)`;
  if (job.link) html += `<br><a href="${esc(job.link)}" target="_blank">Open in AskVdio →</a>`;
  if (job.paste && state) html += `<br><a href="${esc(state.appUrl)}/app" target="_blank">Paste transcript →</a>`;
  if (job.details?.length) html += `<p class="muted">${job.details.slice(0, 5).map(esc).join("<br>")}</p>`;
  box.innerHTML = html;
}

async function refreshPage() {
  const info = await pageInfo();
  const onYouTube = info && info.kind !== "other";
  $("not-youtube").hidden = Boolean(onYouTube);
  $("page-title").hidden = !onYouTube;
  $("page-title").textContent = onYouTube ? info.title : "";
  $("index-video").hidden = !onYouTube || info.kind !== "video";
  $("index-playlist").hidden = !onYouTube || !info.playlistId;
  const working = info?.job?.state === "working";
  $("index-video").disabled = working;
  $("index-playlist").disabled = working;
  renderJob(info?.job);
  return info;
}

async function load() {
  tabId = (await activeTab())?.id ?? null;
  state = await chrome.runtime.sendMessage({ type: "state" });
  $("open-app").href = `${state.appUrl}/app`;
  $("connect").hidden = state.connected;
  $("main").hidden = !state.connected;
  $("disconnect").hidden = !state.connected;
  $("account").textContent = state.connected ? state.email || state.usage?.name || "Connected" : "";
  if (state.usageError?.status === 401) {
    $("connect").hidden = false;
    $("main").hidden = true;
  }
  renderUsage(state.usage);
  if (state.connected) await refreshPage();
}

$("connect-btn").addEventListener("click", async () => {
  const appUrl = state?.appUrl || "https://askvdio.vercel.app";
  await chrome.tabs.create({ url: `${appUrl}/app/settings?connect=extension#extension` });
  window.close();
});

$("key-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const result = await chrome.runtime.sendMessage({ type: "set-key", key: $("key-input").value });
  $("key-error").hidden = result.ok;
  $("key-error").textContent = result.ok ? "" : result.message;
  if (result.ok) load();
});

$("disconnect").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "disconnect" });
  load();
});

for (const [id, type] of [
  ["index-video", "index-video"],
  ["index-playlist", "index-playlist"],
]) {
  $(id).addEventListener("click", async () => {
    await chrome.tabs.sendMessage(tabId, { type });
    poll();
  });
}

// While the popup is open, follow the job's progress.
let polling = null;
function poll() {
  clearInterval(polling);
  polling = setInterval(async () => {
    const info = await refreshPage();
    if (info?.job?.state !== "working") {
      clearInterval(polling);
      const fresh = await chrome.runtime.sendMessage({ type: "state" });
      renderUsage(fresh.usage);
    }
  }, 800);
}

load().then(async () => {
  const info = await pageInfo();
  if (info?.job?.state === "working") poll();
});
