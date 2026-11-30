/** Green home signal when a job saves a new output. */

const MEDIA_KEYS = ["images", "gifs", "video", "videos", "audio", "files"];
const SAVED_WITHOUT_TYPE = new Set(["gifs", "video", "videos", "audio"]);
const GREEN = "#1f8a4c";

const seen = new Set();
let unseen = false;
let baselined = false;
let scanFlight = null;
let scanAgain = false;
let scanTimer = null;
let listening = false;
const watchedButtons = new WeakSet();
const watchedDocs = new WeakSet();

export function assetIdentity(detail) {
  const files = savedFiles(detail?.output);
  if (!files.length) return null;
  const prompt = detail.prompt_id || detail.promptId || "";
  const node = detail.display_node || detail.node || "";
  return `${prompt}\n${node}\n${files.slice().sort().join("\n")}`;
}

export function rememberAsset(detail) {
  return absorbAssetIds([assetIdentity(detail)], false);
}

export function absorbAssetIds(ids, baseline) {
  let fresh = false;
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (!baseline) fresh = true;
  }
  if (fresh) unseen = true;
  return fresh;
}

export function identitiesFromQueueItems(items) {
  const ids = [];
  if (!Array.isArray(items)) return ids;
  for (const item of items) {
    const outputs = item?.[3]?.outputs;
    if (!outputs || typeof outputs !== "object") continue;
    const promptId = item[1] || "";
    for (const [node, output] of Object.entries(outputs)) {
      const id = assetIdentity({prompt_id: promptId, node, output});
      if (id) ids.push(id);
    }
  }
  return ids;
}

export function homeHighlightState(tabSelected) {
  return {
    header: unseen,
    button: unseen && tabSelected !== true,
  };
}

export function paintTarget(element, on) {
  if (!element?.classList || !element.style) return;
  const marked = element.dataset?.qmHomeHighlight === "1";
  if (on && marked && element.classList.contains("qm-home-highlight")) return;
  if (!on && !marked) return;
  element.classList.toggle("qm-home-highlight", on === true);
  if (on) {
    element.style.setProperty("background-color", GREEN, "important");
    element.style.setProperty("color", "#ffffff", "important");
    element.dataset.qmHomeHighlight = "1";
    return;
  }
  if (element.dataset?.qmHomeHighlight !== "1") return;
  element.style.removeProperty("background-color");
  element.style.removeProperty("color");
  delete element.dataset.qmHomeHighlight;
}

export function resetHomeHighlightForTests() {
  seen.clear();
  unseen = false;
  baselined = false;
  scanFlight = null;
  scanAgain = false;
  if (scanTimer) clearTimeout(scanTimer);
  scanTimer = null;
  listening = false;
}

export function installHomeHighlight(app) {
  if (listening || !app?.api?.addEventListener) return;
  listening = true;

  app.api.addEventListener("executed", (event) => {
    if (!rememberAsset(event?.detail)) return;
    paint();
  });

  app.api.addEventListener("status", () => scheduleScan());
  scheduleScan();
  document.addEventListener("click", onParentClick, true);
}

function savedFiles(output) {
  if (!output || typeof output !== "object" || Array.isArray(output)) return [];
  const files = [];
  for (const key of MEDIA_KEYS) {
    const entries = output[key];
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue;
      const filename = entry.filename;
      if (typeof filename !== "string" || !filename) continue;
      const type = entry.type;
      if (type === "output" || (type == null && SAVED_WITHOUT_TYPE.has(key))) {
        files.push(`${key}:${entry.subfolder || ""}/${filename}`);
      }
    }
  }
  return files;
}

function scheduleScan() {
  if (scanTimer) clearTimeout(scanTimer);
  scanTimer = setTimeout(() => {
    scanTimer = null;
    scanCompleted();
  }, 200);
}

async function scanCompleted() {
  if (scanFlight) {
    scanAgain = true;
    return;
  }
  scanFlight = true;
  const baseline = !baselined;
  try {
    const response = await fetch("/queue_manager/queue?route=completed&page=0&page_size=20&order=desc");
    if (!response.ok) return;
    const data = await response.json();
    absorbAssetIds(identitiesFromQueueItems(data?.pending), baseline);
    baselined = true;
  } catch (error) {
    console.error("Could not check for new job outputs:", error);
  } finally {
    scanFlight = false;
    paint();
    if (scanAgain) {
      scanAgain = false;
      scheduleScan();
    }
  }
}

function queueButton() {
  return document.querySelector('[data-testid="comfyui-queue-manager-tab-button"]')
    || document.querySelector(".comfyui-queue-manager-tab-button");
}

function tabSelected(button) {
  if (!button) return false;
  return button.classList.contains("side-bar-button-selected") || button.getAttribute("aria-pressed") === "true";
}

function paint() {
  const button = queueButton();
  watchButton(button);
  const state = homeHighlightState(tabSelected(button));
  paintTarget(button, state.button);
  document.querySelectorAll(".comfyui-queue-manager iframe").forEach((iframe) => {
    const doc = iframe.contentDocument;
    if (!doc) return;
    watchDocument(doc);
    paintTarget(doc.querySelector("header.header"), state.header);
  });
}

function watchButton(button) {
  if (!button || watchedButtons.has(button)) return;
  watchedButtons.add(button);
  const observer = new MutationObserver(() => paint());
  observer.observe(button, {attributes: true, attributeFilter: ["class"]});
}

function watchDocument(doc) {
  if (!doc.body || watchedDocs.has(doc)) return;
  watchedDocs.add(doc);
  const observer = new MutationObserver(() => paint());
  observer.observe(doc.body, {childList: true, subtree: true, attributes: true, attributeFilter: ["class"]});
  doc.addEventListener("click", onFrameClick, true);
  const iframe = [...document.querySelectorAll(".comfyui-queue-manager iframe")].find((frame) => frame.contentDocument === doc);
  if (iframe && iframe.dataset.qmHomeLoad !== "1") {
    iframe.dataset.qmHomeLoad = "1";
    iframe.addEventListener("load", () => {
      watchedDocs.delete(doc);
      paint();
    });
  }
}

function onParentClick(event) {
  const button = queueButton();
  if (!button || (event.target !== button && !button.contains(event.target))) return;
  requestAnimationFrame(paint);
}

function onFrameClick(event) {
  const doc = event.currentTarget;
  if (!doc || !unseen) return;
  const header = doc.querySelector?.("header.header");
  const target = event.target?.closest ? event.target : event.target?.parentElement;
  const completed = target?.closest?.(".tab.completed");
  const onHeader = header && target && (target === header || header.contains(target));
  if (!onHeader && !completed) return;
  unseen = false;
  paint();
}
