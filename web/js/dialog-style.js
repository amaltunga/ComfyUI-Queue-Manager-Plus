export function heading(text) {
  const node = document.createElement("div");
  node.textContent = text;
  node.style.cssText = "font-weight:600";
  return node;
}

export function label(text) {
  const node = document.createElement("label");
  node.textContent = text;
  node.style.cssText = "font-size:12px;opacity:0.8";
  return node;
}

export function message(text) {
  const node = document.createElement("div");
  node.className = "qm-job-status";
  node.textContent = text;
  node.style.cssText = "min-height:1.2em;font-size:13px";
  return node;
}

export function fieldStyle() {
  return [
    "width:100%",
    "box-sizing:border-box",
    "background:#111",
    "color:inherit",
    "border:1px solid rgba(255,255,255,0.2)",
    "border-radius:6px",
    "padding:8px",
    "font:inherit",
  ].join(";");
}

export function buttonStyle(background) {
  return [
    "background:" + background,
    "color:inherit",
    "border:1px solid rgba(255,255,255,0.25)",
    "border-radius:6px",
    "padding:6px 12px",
    "cursor:pointer",
  ].join(";");
}
