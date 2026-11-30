import { queueStatsPresentation, readEstimate, renderQueueStats, summarizeQueue } from "./queue-stats.mjs";

const state = {
  promptId: null,
  nodes: {},
  titles: new Map(),
  nodeTotal: 0,
  loadedFor: null,
};

let jobsCache = [];
let jobsLoaded = false;
let estimateTimer = null;
let estimateFetch = false;
let estimateAgain = false;

let painting = false;
let paintQueued = false;
let listening = false;
let comfyApp = null;

export function installJobProgress(app) {
  comfyApp = app;
  if (listening) return;
  listening = true;

  const refreshEstimates = () => requestEstimateRefresh();
  app.api.addEventListener("status", refreshEstimates);
  app.api.addEventListener("queue-manager-queue-updated", refreshEstimates);
  app.api.addEventListener("execution_success", refreshEstimates);
  app.api.addEventListener("execution_error", refreshEstimates);
  app.api.addEventListener("execution_interrupted", refreshEstimates);

  app.api.addEventListener("execution_start", (event) => {
    const promptId = event.detail?.prompt_id;
    if (!promptId) return;
    state.promptId = promptId;
    state.nodes = {};
    rememberWorkflow(promptId);
    requestEstimateRefresh();
    schedulePaint();
  });

  requestEstimateRefresh();

  app.api.addEventListener("progress_state", (event) => {
    const detail = event.detail || {};
    if (!detail.nodes) return;
    state.promptId = detail.prompt_id || state.promptId;
    state.nodes = detail.nodes;
    if (state.promptId && state.loadedFor !== state.promptId) rememberWorkflow(state.promptId);
    schedulePaint();
  });

  app.api.addEventListener("progress", (event) => {
    const detail = event.detail || {};
    const nodeId = detail.node == null ? "" : String(detail.node);
    if (!nodeId) return;
    const current = state.nodes[nodeId] || {};
    state.nodes = {
      ...state.nodes,
      [nodeId]: {
        ...current,
        value: detail.value,
        max: detail.max,
        state: "running",
        node_id: nodeId,
        display_node_id: current.display_node_id || nodeId,
        prompt_id: detail.prompt_id || state.promptId,
      },
    };
    schedulePaint();
  });

  const clear = () => {
    state.nodes = {};
    schedulePaint();
  };
  app.api.addEventListener("execution_success", clear);
  app.api.addEventListener("execution_error", clear);
  app.api.addEventListener("execution_interrupted", clear);
}

export function bindJobProgress(iframe) {
  if (!iframe || iframe.dataset.jobProgressBound === "1") return;
  iframe.dataset.jobProgressBound = "1";
  const hook = () => watchProgress(iframe);
  iframe.addEventListener("load", hook);
  if (iframe.contentDocument && iframe.contentDocument.readyState === "complete") hook();
}

export function installComfySkin(iframe) {
  if (!iframe || iframe.dataset.comfySkin === "1") return;
  iframe.dataset.comfySkin = "1";
  const apply = () => {
    const doc = iframe.contentDocument;
    if (!doc || !doc.head || doc.getElementById("qm-comfy-skin")) return;
    copyTheme(doc);
    const link = doc.createElement("link");
    link.id = "qm-comfy-skin";
    link.rel = "stylesheet";
    link.href = new URL("../styles/comfy-skin.css", import.meta.url).href;
    doc.head.appendChild(link);
    schedulePaint();
  };
  iframe.addEventListener("load", apply);
  if (iframe.contentDocument && iframe.contentDocument.readyState === "complete") apply();
}

function watchProgress(iframe) {
  const doc = iframe.contentDocument;
  if (!doc || !doc.body || doc.body.dataset.jobProgressWatch === "1") return;
  doc.body.dataset.jobProgressWatch = "1";
  const observer = new MutationObserver(() => {
    if (painting) return;
    if (!doc.querySelector(".queue-table tbody") && !doc.querySelector("tr.running")) return;
    const onQueue = !!doc.querySelector(".route-queue");
    const running = doc.querySelector("tr.running");
    const stage = doc.querySelector("tr.qm-stage-row");
    if (!onQueue && stage) schedulePaint();
    else if (onQueue && !stage) schedulePaint();
    else if (running && stage && stage.previousElementSibling !== running) schedulePaint();
  });
  observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
  schedulePaint();
}

function copyTheme(doc) {
  const from = getComputedStyle(document.documentElement);
  const root = doc.documentElement;
  for (let index = 0; index < from.length; index += 1) {
    const prop = from.item(index);
    if (prop && prop.startsWith("--")) {
      root.style.setProperty(prop, from.getPropertyValue(prop));
    }
  }
}

async function rememberWorkflow(promptId) {
  state.loadedFor = promptId;
  try {
    const response = await fetch("/queue_manager/queue?route=queue&page=0&page_size=20");
    if (!response.ok) return;
    const data = await response.json();
    const jobs = [...(data.running || []), ...(data.pending || [])];
    const job = jobs.find((item) => item?.[1] === promptId) || (data.running || [])[0];
    const nodes = job?.[3]?.extra_pnginfo?.workflow?.nodes;
    if (!Array.isArray(nodes)) return;
    state.titles = new Map();
    let count = 0;
    for (const node of nodes) {
      if (node?.mode === 2 || node?.mode === 4) continue;
      count += 1;
      state.titles.set(String(node.id), node.title || node.type || String(node.id));
    }
    state.nodeTotal = count;
    schedulePaint();
  } catch (error) {
    console.error("Could not read workflow stage names:", error);
  }
}

function hasStages() {
  return Object.keys(state.nodes).length > 0;
}

function schedulePaint() {
  if (paintQueued) return;
  paintQueued = true;
  requestAnimationFrame(() => {
    paintQueued = false;
    paint();
  });
}

function requestEstimateRefresh() {
  if (estimateTimer) clearTimeout(estimateTimer);
  estimateTimer = setTimeout(() => {
    estimateTimer = null;
    loadEstimateJobs();
  }, 200);
}

async function loadEstimateJobs() {
  if (estimateFetch) {
    estimateAgain = true;
    return;
  }
  estimateFetch = true;
  try {
    const response = await fetch("/queue_manager/estimate_jobs");
    if (!response.ok) return;
    const data = await response.json();
    const jobs = Array.isArray(data.jobs) ? data.jobs : [];
    jobsCache = jobs.map((job) => ({
      running: job?.running === true,
      estimate: readEstimate(job?.estimate),
    }));
    jobsLoaded = true;
    schedulePaint();
  } catch (error) {
    console.error("Could not read queue estimates:", error);
  } finally {
    estimateFetch = false;
    if (estimateAgain) {
      estimateAgain = false;
      requestEstimateRefresh();
    }
  }
}

function paint() {
  if (painting) return;
  const iframe = document.querySelector(".comfyui-queue-manager iframe");
  const doc = iframe?.contentDocument;
  if (!doc?.body) return;
  const onQueue = !!doc.querySelector(".route-queue");
  const running = doc.querySelector("tr.running");
  let row = doc.querySelector("tr.qm-stage-row");
  if (!onQueue) {
    row?.remove();
    return;
  }
  const tbody = doc.querySelector(".queue-table tbody");
  if (!running && !tbody) {
    row?.remove();
    return;
  }
  painting = true;
  try {
    if (!row) {
      row = doc.createElement("tr");
      row.className = "qm-stage-row";
      row.setAttribute("data-selection-ignore", "true");
      const cell = doc.createElement("td");
      cell.colSpan = 100;
      row.append(cell);
    }
    if (running) running.after(row);
    else tbody.prepend(row);
    const presentation = queueStatsPresentation(summarizeQueue(jobsCache, currentRemaining()), { loaded: jobsLoaded });
    row.querySelector("td").replaceChildren(renderQueueStats(doc, {
      presentation,
      progress: progressView(running),
    }));
  } finally {
    painting = false;
  }
}

function currentRemaining() {
  if (!hasStages()) return 1;
  const entries = Object.values(state.nodes);
  const running = entries.filter((node) => node.state === "running");
  const finished = entries.filter((node) => node.state === "finished");
  return 1 - overallPercent(entries, finished.length, running) / 100;
}

function progressView(runningRow) {
  if (runningRow && hasStages()) {
    const entries = Object.values(state.nodes);
    const running = entries.filter((node) => node.state === "running");
    const finished = entries.filter((node) => node.state === "finished");
    const lines = [
      { name: "Total", percent: overallPercent(entries, finished.length, running), kind: "total" },
    ];
    for (const node of running) {
      lines.push({ name: stageName(node), percent: stagePercent(node), kind: "running" });
    }
    let done = null;
    if (finished.length) {
      const names = finished.slice(-3).map(stageName).join(", ");
      done = finished.length === 1 ? `${names} done` : `${finished.length} stages done · ${names}`;
    }
    return { lines, done };
  }
  if (!runningRow) {
    return {
      lines: [
        { name: "Total", percent: 0, kind: "total" },
        { name: "Idle", percent: 0, kind: "running" },
      ],
      done: "No job is running",
    };
  }
  return { lines: [], done: null };
}

function overallPercent(entries, finishedCount, running) {
  const runningFraction = running.reduce((sum, node) => sum + stagePercent(node) / 100, 0);
  const done = finishedCount + runningFraction;
  if (state.nodeTotal > 0) {
    return Math.max(0, Math.min(100, Math.round((done / state.nodeTotal) * 100)));
  }
  if (!entries.length) return 0;
  const average = entries.reduce((sum, node) => sum + stagePercent(node), 0) / entries.length;
  return Math.round(average);
}

function stagePercent(node) {
  if (node.state === "finished" || node.state === "error") return node.state === "finished" ? 100 : 0;
  const max = Number(node.max);
  const value = Number(node.value);
  if (!Number.isFinite(max) || max <= 0 || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round((value / max) * 100)));
}

function stageName(node) {
  const id = String(node.display_node_id || node.node_id || "");
  if (state.titles.has(id)) return state.titles.get(id);
  const graph = comfyApp?.graph;
  const found = graph?.getNodeById?.(id) || graph?.getNodeById?.(Number(id));
  return found?.title || found?.type || `Node ${id}`;
}
