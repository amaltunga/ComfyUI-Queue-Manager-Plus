/** Queue count and remaining-time totals for the progress row. */

export function readEstimate(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return value;
}

export function clampRemaining(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 1;
  if (number < 0) return 0;
  if (number > 1) return 1;
  return number;
}

/**
 * Sum the running job and every waiting job.
 * A running estimate is multiplied by the fraction still left.
 * Jobs without an estimate stay in the count and out of the time.
 */
export function summarizeQueue(jobs, runningRemaining = 1) {
  const list = Array.isArray(jobs) ? jobs : [];
  const remaining = clampRemaining(runningRemaining);
  let running = 0;
  let waiting = 0;
  let withEstimate = 0;
  let withoutEstimate = 0;
  let runningIncluded = 0;
  let seconds = 0;

  for (const job of list) {
    const isRunning = job?.running === true;
    if (isRunning) running += 1;
    else waiting += 1;
    const estimate = readEstimate(job?.estimate);
    if (estimate == null) {
      withoutEstimate += 1;
      continue;
    }
    withEstimate += 1;
    if (isRunning) runningIncluded += 1;
    seconds += isRunning ? estimate * remaining : estimate;
  }

  const total = running + waiting;
  return {
    total,
    running,
    waiting,
    withEstimate,
    withoutEstimate,
    runningIncluded,
    seconds: withEstimate > 0 ? seconds : null,
    empty: total === 0,
  };
}

export function formatStatDuration(seconds) {
  if (seconds == null || !Number.isFinite(Number(seconds))) return "--";
  const total = Math.max(0, Math.round(Number(seconds)));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const parts = [];
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  if (minutes) parts.push(`${minutes}m`);
  if (secs || parts.length === 0) parts.push(`${secs}s`);
  return parts.join(" ");
}

function jobWord(count) {
  return count === 1 ? "job" : "jobs";
}

export function queueStatsPresentation(summary, options = {}) {
  const loaded = options.loaded !== false;
  if (!loaded) {
    return {
      countValue: "—",
      countLabel: "jobs in queue",
      countSub: "",
      timeValue: "—",
      timeLabel: "estimated time",
      timeSub: "",
      warning: null,
    };
  }

  const stats = summary || summarizeQueue([]);
  const countValue = String(stats.total);
  const countLabel = "jobs in queue";
  const countSub = stats.empty ? "Queue is empty" : `${stats.running} running + ${stats.waiting} waiting`;

  if (stats.empty) {
    return {
      countValue,
      countLabel,
      countSub,
      timeValue: "--",
      timeLabel: "estimated time",
      timeSub: "Nothing queued",
      warning: null,
    };
  }

  if (!stats.withEstimate) {
    const verb = stats.total === 1 ? "is" : "are";
    return {
      countValue,
      countLabel,
      countSub,
      timeValue: "--",
      timeLabel: "No estimates yet",
      timeSub: "",
      warning: `All ${stats.total} ${jobWord(stats.total)} ${verb} waiting for a first estimate`,
    };
  }

  const timeLabel = stats.withEstimate === stats.total
    ? `estimated, all ${stats.total} ${jobWord(stats.total)}`
    : `estimated, ${stats.withEstimate} of ${stats.total} ${jobWord(stats.total)}`;
  const timeSub = stats.runningIncluded > 0 ? "incl. running job" : "waiting jobs";
  const warning = stats.withoutEstimate > 0
    ? `${stats.withoutEstimate} ${jobWord(stats.withoutEstimate)} not included (no estimate yet)`
    : null;

  return {
    countValue,
    countLabel,
    countSub,
    timeValue: formatStatDuration(stats.seconds),
    timeLabel,
    timeSub,
    warning,
  };
}

export function renderQueueStats(doc, { presentation, progress }) {
  const wrap = doc.createElement("div");
  wrap.className = "qm-stage-wrap";
  const root = doc.createElement("div");
  root.className = "qm-stages";

  const progressEl = doc.createElement("div");
  progressEl.className = "qm-stage-progress";
  for (const line of progress?.lines || []) {
    progressEl.append(stageLine(doc, line.name, line.percent, line.kind));
  }
  if (progress?.done) {
    const done = doc.createElement("div");
    done.className = "qm-stage-done";
    done.textContent = progress.done;
    progressEl.append(done);
  }

  const stats = doc.createElement("div");
  stats.className = "qm-queue-stats";
  stats.setAttribute("role", "group");
  stats.setAttribute("aria-label", "Queue statistics");
  stats.append(statTile(doc, presentation.countValue, presentation.countLabel, presentation.countSub));
  stats.append(statTile(doc, presentation.timeValue, presentation.timeLabel, presentation.timeSub));

  root.append(progressEl, stats);
  if (presentation.warning) root.append(warningLine(doc, presentation.warning));
  wrap.append(root);
  return wrap;
}

function stageLine(doc, name, percent, kind) {
  const safe = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
  const line = doc.createElement("div");
  line.className = `qm-stage ${kind || "total"}`;
  const label = doc.createElement("span");
  label.className = "qm-stage-name";
  label.textContent = name;
  label.title = name;
  const value = doc.createElement("span");
  value.className = "qm-stage-pct";
  value.textContent = `${safe}%`;
  const bar = doc.createElement("div");
  bar.className = "qm-stage-bar";
  const fill = doc.createElement("span");
  fill.style.width = `${safe}%`;
  bar.append(fill);
  line.append(label, value, bar);
  return line;
}

function statTile(doc, value, label, sub) {
  const tile = doc.createElement("div");
  tile.className = "qm-stat";
  const parts = [value, label, sub].filter(Boolean);
  tile.setAttribute("role", "status");
  tile.setAttribute("aria-label", parts.join(", "));
  const valueEl = doc.createElement("div");
  valueEl.className = "qm-stat-value";
  valueEl.textContent = value;
  const labelEl = doc.createElement("div");
  labelEl.className = "qm-stat-label";
  labelEl.textContent = label;
  tile.append(valueEl, labelEl);
  if (sub) {
    const subEl = doc.createElement("div");
    subEl.className = "qm-stat-sub";
    subEl.textContent = sub;
    tile.append(subEl);
  }
  return tile;
}

function warningLine(doc, text) {
  const line = doc.createElement("p");
  line.className = "qm-stat-warn";
  line.setAttribute("role", "note");
  line.append(warningIcon(doc));
  const label = doc.createElement("span");
  label.textContent = text;
  line.append(label);
  return line;
}

function warningIcon(doc) {
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const circle = doc.createElementNS("http://www.w3.org/2000/svg", "circle");
  circle.setAttribute("cx", "8");
  circle.setAttribute("cy", "8");
  circle.setAttribute("r", "6.25");
  circle.setAttribute("fill", "none");
  circle.setAttribute("stroke", "currentColor");
  circle.setAttribute("stroke-width", "1.4");
  const mark = doc.createElementNS("http://www.w3.org/2000/svg", "path");
  mark.setAttribute("fill", "currentColor");
  mark.setAttribute("d", "M7.25 4.2h1.5v5h-1.5zm0 6.1h1.5V12h-1.5z");
  svg.append(circle, mark);
  return svg;
}
