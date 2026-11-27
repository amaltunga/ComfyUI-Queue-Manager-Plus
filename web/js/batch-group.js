let active = null;
let groups = {};

function newGroupId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else {
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function tagSubmission(entry) {
  if (!entry || typeof entry !== "object" || typeof entry.qmGroup === "string") return;
  const count = Math.floor(Number(entry.batchCount));
  if (!Number.isFinite(count) || count < 2) return;
  entry.qmGroup = newGroupId();
  entry.qmGroupLeft = count;
}

export function installSubmissionGroups(app) {
  const items = app?.queueItems;
  if (!items || items.qmSubmissionGroups) return;
  items.qmSubmissionGroups = true;
  const origPush = items.push;
  const origPop = items.pop;
  items.push = function push(...entries) {
    entries.forEach(tagSubmission);
    return origPush.apply(this, entries);
  };
  items.pop = function pop() {
    const entry = origPop.call(this);
    active = null;
    if (entry && typeof entry.qmGroup === "string" && entry.qmGroupLeft > 0) {
      active = { id: entry.qmGroup, left: entry.qmGroupLeft };
    }
    return entry;
  };
}

export function stampSubmissionGroup(data) {
  if (!active) return;
  const id = active.id;
  active.left -= 1;
  if (active.left <= 0) active = null;
  const workflow = data?.workflow;
  if (!workflow || typeof workflow !== "object") return;
  workflow.queue_manager_group = id;
}

export function setBatchGroups(next) {
  groups = next && typeof next === "object" ? next : {};
}

export function paintBatchMark(doc, row, id) {
  const nameCell = row.querySelector("td.name .name-cell") || row.querySelector("td.name");
  if (!nameCell) return;
  const onList = !!doc.querySelector(".route-queue, .route-archive");
  const info = onList ? groups[id] : null;
  let chip = nameCell.querySelector(".qm-batch");
  if (!info?.label) {
    chip?.remove();
    return;
  }
  if (!chip) {
    chip = doc.createElement("span");
    chip.className = "qm-batch";
    const swatch = nameCell.querySelector(".qm-workflow-swatch");
    if (swatch) swatch.after(chip);
    else nameCell.insertBefore(chip, nameCell.firstChild);
  }
  chip.textContent = info.label;
  chip.style.color = info.color || "";
  chip.title = "Submitted together";
}
