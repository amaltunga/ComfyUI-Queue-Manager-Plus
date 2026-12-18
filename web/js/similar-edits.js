import { buttonStyle, heading, message } from "./dialog-style.js";

const DIALOG_ID = "qm-similar-edits";
const TOAST_ID = "qm-edit-toast";

export function shortText(value, max = 60) {
  const text = String(value).replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function changeSummary(change) {
  const quote = (value) => (typeof value === "string" ? `“${shortText(value)}”` : String(value));
  return `${change.label || change.input}: ${quote(change.from)} → ${quote(change.to)}`;
}

export function confirmLabel(count) {
  return `Apply to ${count} ${count === 1 ? "job" : "jobs"}`;
}

export function selectionSummary(total, selected) {
  return `${selected} of ${total} selected`;
}

export function changedLabel(changed, skipped) {
  const jobs = `${changed} ${changed === 1 ? "job" : "jobs"}`;
  return skipped > 0 ? `${jobs} changed, ${skipped} skipped because they no longer matched` : `${jobs} changed`;
}

function plainChange({ node_id, input, from, to }) {
  return { node_id, input, from, to };
}

async function post(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
}

export async function fetchSimilar(sourceId, change) {
  const body = await post("/queue_manager/similar_jobs", { id: Number(sourceId), change: plainChange(change) });
  return { change: { ...body.change, label: change.label }, jobs: body.jobs };
}

function applyEdit(sourceId, change, ids, undo) {
  return post("/queue_manager/apply_edit", { id: Number(sourceId), change: plainChange(change), ids, undo });
}

export function closeSimilarDialog() {
  const overlay = document.getElementById(DIALOG_ID);
  if (!overlay) return;
  if (overlay._onKey) document.removeEventListener("keydown", overlay._onKey);
  overlay.remove();
}

export function openSimilarDialog({ sourceId, change, jobs, onChanged }) {
  closeSimilarDialog();
  const selected = new Set(jobs.map((job) => job.id));

  const overlay = document.createElement("div");
  overlay.id = DIALOG_ID;
  overlay.style.cssText = [
    "position:fixed",
    "inset:0",
    "z-index:10001",
    "background:rgba(0,0,0,0.55)",
    "display:flex",
    "align-items:center",
    "justify-content:center",
    "padding:24px",
  ].join(";");
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) closeSimilarDialog();
  });

  const panel = document.createElement("div");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Apply this edit to similar jobs");
  panel.style.cssText = [
    "width:min(640px, 100%)",
    "max-height:calc(100vh - 48px)",
    "background:var(--comfy-menu-bg, #202020)",
    "color:var(--fg-color, #ddd)",
    "border:1px solid rgba(255,255,255,0.16)",
    "border-radius:10px",
    "padding:16px",
    "display:flex",
    "flex-direction:column",
    "gap:10px",
    "box-shadow:0 16px 50px rgba(0,0,0,0.45)",
  ].join(";");
  overlay.appendChild(panel);

  const summary = message(changeSummary(change));
  summary.style.opacity = "0.8";

  const toolbar = document.createElement("div");
  toolbar.style.cssText = "display:flex;align-items:center;gap:8px";
  const selectAll = smallButton("Select all");
  const selectNone = smallButton("None");
  const count = document.createElement("span");
  count.style.cssText = "margin-left:auto;font-size:12px;opacity:0.8";
  toolbar.append(selectAll, selectNone, count);

  const list = document.createElement("div");
  list.style.cssText = [
    "overflow:auto",
    "min-height:60px",
    "border:1px solid rgba(255,255,255,0.16)",
    "border-radius:6px",
  ].join(";");

  const boxes = new Map();
  jobs.forEach((job) => {
    const row = document.createElement("label");
    row.className = "qm-similar-job";
    row.style.cssText = "display:flex;gap:8px;align-items:flex-start;padding:6px 8px;cursor:pointer;border-bottom:1px solid rgba(255,255,255,0.08)";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = true;
    box.style.marginTop = "2px";
    box.addEventListener("change", () => {
      if (box.checked) selected.add(job.id);
      else selected.delete(job.id);
      refresh();
    });
    boxes.set(job.id, box);
    const text = document.createElement("div");
    text.style.cssText = "min-width:0;flex:1";
    const top = document.createElement("div");
    top.style.cssText = "display:flex;gap:6px;align-items:baseline";
    const name = document.createElement("span");
    name.textContent = job.name || "Untitled job";
    name.style.cssText = "font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
    const place = document.createElement("span");
    place.textContent = job.archived ? "Archive" : `#${job.number}`;
    place.style.cssText = "font-size:11px;opacity:0.7;flex:none";
    top.append(name, place);
    const preview = document.createElement("div");
    preview.textContent = job.preview;
    preview.style.cssText = "font-size:12px;opacity:0.7;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
    text.append(top, preview);
    row.append(box, text);
    list.appendChild(row);
  });

  const status = message("");
  const actions = document.createElement("div");
  actions.style.cssText = "display:flex;gap:8px;justify-content:flex-end";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "Cancel";
  cancel.style.cssText = buttonStyle("transparent");
  cancel.addEventListener("click", closeSimilarDialog);
  const confirm = document.createElement("button");
  confirm.type = "button";
  confirm.className = "qm-similar-confirm";
  confirm.style.cssText = buttonStyle("#2f9e44");
  actions.append(cancel, confirm);

  function refresh() {
    count.textContent = selectionSummary(jobs.length, selected.size);
    confirm.textContent = confirmLabel(selected.size);
    confirm.disabled = selected.size === 0;
    confirm.style.opacity = confirm.disabled ? "0.5" : "1";
    confirm.style.cursor = confirm.disabled ? "default" : "pointer";
  }

  function setAll(on) {
    jobs.forEach((job) => {
      boxes.get(job.id).checked = on;
      if (on) selected.add(job.id);
      else selected.delete(job.id);
    });
    refresh();
  }
  selectAll.addEventListener("click", () => setAll(true));
  selectNone.addEventListener("click", () => setAll(false));

  confirm.addEventListener("click", async () => {
    const ids = jobs.filter((job) => selected.has(job.id)).map((job) => job.id);
    if (!ids.length) return;
    confirm.disabled = true;
    status.textContent = "Applying…";
    try {
      const result = await applyEdit(sourceId, change, ids, false);
      closeSimilarDialog();
      onChanged?.();
      showEditToast(sourceId, change, result, onChanged);
    } catch (error) {
      status.textContent = error.message || "Could not apply the edit";
      refresh();
    }
  });

  const onKey = (event) => {
    if (event.key === "Escape") closeSimilarDialog();
  };
  document.addEventListener("keydown", onKey);
  overlay._onKey = onKey;

  panel.append(heading("Apply this edit to similar jobs"), summary, toolbar, list, status, actions);
  document.body.appendChild(overlay);
  refresh();
  confirm.focus();
}

function smallButton(text) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.style.cssText = buttonStyle("transparent") + ";padding:3px 8px;font-size:12px";
  return button;
}

export function closeEditToast() {
  document.getElementById(TOAST_ID)?.remove();
}

function showEditToast(sourceId, change, result, onChanged) {
  closeEditToast();
  const toast = document.createElement("div");
  toast.id = TOAST_ID;
  toast.setAttribute("role", "status");
  toast.style.cssText = [
    "position:fixed",
    "right:16px",
    "bottom:16px",
    "z-index:10002",
    "max-width:min(420px, calc(100vw - 32px))",
    "display:flex",
    "align-items:center",
    "gap:10px",
    "background:var(--comfy-menu-bg, #202020)",
    "color:var(--fg-color, #ddd)",
    "border:1px solid rgba(255,255,255,0.16)",
    "border-left:4px solid #2f9e44",
    "border-radius:8px",
    "padding:10px 12px",
    "font-size:13px",
    "box-shadow:0 8px 30px rgba(0,0,0,0.4)",
  ].join(";");
  const text = document.createElement("span");
  text.textContent = changedLabel(result.changed.length, result.skipped.length);
  text.style.flex = "1";
  const undo = document.createElement("button");
  undo.type = "button";
  undo.textContent = "Undo";
  undo.style.cssText = buttonStyle("transparent");
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.textContent = "×";
  dismiss.setAttribute("aria-label", "Dismiss");
  dismiss.style.cssText = buttonStyle("transparent") + ";padding:2px 8px";
  dismiss.addEventListener("click", closeEditToast);
  if (!result.changed.length) undo.hidden = true;
  undo.addEventListener("click", async () => {
    undo.disabled = true;
    try {
      const undone = await applyEdit(sourceId, change, result.changed, true);
      onChanged?.();
      text.textContent = `Undone on ${undone.changed.length} ${undone.changed.length === 1 ? "job" : "jobs"}`;
    } catch (error) {
      text.textContent = error.message || "Could not undo";
    }
    undo.remove();
  });
  toast.append(text, undo, dismiss);
  document.body.appendChild(toast);
}
