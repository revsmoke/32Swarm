/**
 * 32Swarm Face Studio Screen List, Component Palette, Inspector & Linter Panels.
 * Strictly uses .textContent and DOM APIs (zero innerHTML).
 */

const MOODS = ["idle", "thinking", "coding", "needs_input", "done", "error", "sleep"];
const STYLES = ["primary", "secondary", "success", "danger", "ghost"];
const ACCENTS = ["cyan", "emerald", "amber", "lime", "rose", "indigo", "white"];
const BINDINGS = ["", "mood", "headline", "subtext", "battery", "brightness", "volume", "theme", "time", "date", "link", "health", "tiles"];

const KIND_LABELS = {
  face: "Face Art",
  arc: "Rim Arc",
  orbital_ring: "Orbital Ring",
  pill_button: "Pill Button",
  stepper: "Stepper (−/+)",
  text: "Text Label",
  metric: "KPI Metric",
  clock: "Clock",
  radar: "Swarm Radar",
  toggle: "Toggle",
  panel: "Panel Box",
  dots: "View Dots",
  slider: "Slider",
};

function makeField(labelText, controlEl) {
  const wrap = document.createElement("label");
  wrap.className = "studio-field";
  const span = document.createElement("span");
  span.className = "mono-meta";
  span.textContent = labelText;
  wrap.append(span, controlEl);
  return wrap;
}

function makeSelect(options, value, onChange, ariaLabel) {
  const sel = document.createElement("select");
  sel.className = "meta-input";
  sel.setAttribute("aria-label", ariaLabel);
  for (const optVal of options) {
    const opt = document.createElement("option");
    opt.value = optVal;
    opt.textContent = optVal || "(none)";
    if (optVal === (value ?? "")) opt.selected = true;
    sel.appendChild(opt);
  }
  sel.addEventListener("change", () => onChange(sel.value));
  return sel;
}

export function renderScreenList(listEl, store) {
  const project = store.state.project;
  if (!listEl || !project) return;
  const frag = document.createDocumentFragment();
  for (const scr of project.screens) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "studio-screen-btn";
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", String(scr.id === project.activeScreenId));
    btn.dataset.screenId = scr.id;

    const nameSpan = document.createElement("span");
    nameSpan.textContent = scr.name;
    const countSpan = document.createElement("span");
    countSpan.className = "mono-meta tabular-num";
    countSpan.textContent = String(scr.elements.length);
    btn.append(nameSpan, countSpan);

    btn.addEventListener("click", () => store.selectScreen(scr.id));
    li.appendChild(btn);
    frag.appendChild(li);
  }
  listEl.replaceChildren(frag);
}

export function renderPalette(paletteEl, store, onAnnounce) {
  const profile = store.getProfile();
  if (!paletteEl || !profile) return;
  const frag = document.createDocumentFragment();
  for (const kind of profile.allowedKinds) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "studio-palette-btn";
    btn.dataset.addKind = kind;
    btn.textContent = `+ ${KIND_LABELS[kind] || kind}`;
    btn.addEventListener("click", () => {
      const added = store.addElement(kind);
      if (added) onAnnounce?.(`Added ${added.kind} ${added.id}`);
    });
    frag.appendChild(btn);
  }
  paletteEl.replaceChildren(frag);
}

export function renderInspector(containerEl, deleteBtn, store, onAnnounce) {
  if (!containerEl) return;
  const el = store.getSelectedElement();
  if (deleteBtn) deleteBtn.disabled = !el;
  if (!el) {
    const empty = document.createElement("p");
    empty.className = "mono-meta";
    empty.textContent = "Click an element on the canvas or add one from the palette.";
    containerEl.replaceChildren(empty);
    return;
  }

  const frag = document.createDocumentFragment();
  const update = (patch) => {
    store.mutateProject(() => {
      const cur = store.getSelectedElement();
      if (!cur) return;
      Object.assign(cur, patch);
    }, { reason: "inspector" });
  };

  // ID + Kind badge
  const idRow = document.createElement("div");
  idRow.className = "mono-meta";
  idRow.textContent = `${el.id} · ${KIND_LABELS[el.kind] || el.kind}`;
  frag.appendChild(idRow);

  // Numeric geometry grid (x, y, w, h)
  const grid = document.createElement("div");
  grid.className = "studio-field-grid";
  for (const key of ["x", "y", "w", "h"]) {
    const inp = document.createElement("input");
    inp.type = "number";
    inp.className = "meta-input tabular-num";
    inp.value = String(el[key]);
    inp.dataset.prop = key;
    inp.setAttribute("aria-label", `Element ${key}`);
    inp.addEventListener("change", () => {
      const n = Number.parseInt(inp.value, 10);
      if (!Number.isFinite(n)) return;
      update({ [key]: key === "w" || key === "h" ? Math.max(4, n) : n });
    });
    grid.appendChild(makeField(key.toUpperCase(), inp));
  }
  frag.appendChild(grid);

  // Single-pointer accessible nudge controls (move without drag)
  const nudgeRow = document.createElement("div");
  nudgeRow.className = "studio-nudge-row";
  for (const [label, dx, dy, dir] of [["←", -4, 0, "left"], ["→", 4, 0, "right"], ["↑", 0, -4, "up"], ["↓", 0, 4, "down"]]) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn btn-ghost btn-sm";
    b.textContent = label;
    b.setAttribute("aria-label", `Move ${dir}`);
    b.addEventListener("click", () => {
      update({ x: el.x + dx, y: el.y + dy });
      onAnnounce?.(`${el.id} moved ${dir}`);
    });
    nudgeRow.appendChild(b);
  }
  frag.appendChild(nudgeRow);

  // Label, Sublabel, ActionId
  for (const [key, title, maxLen] of [["label", "Label", 23], ["sublabel", "Sublabel", 23], ["actionId", "Action ID", 23]]) {
    const inp = document.createElement("input");
    inp.className = "meta-input";
    inp.maxLength = maxLen;
    inp.value = el[key] ?? "";
    inp.dataset.prop = key;
    inp.addEventListener("change", () => {
      const val = inp.value.trim();
      update({ [key]: val || undefined });
    });
    frag.appendChild(makeField(title, inp));
  }

  // Binding, Style, Accent, Text Size
  const metaGrid = document.createElement("div");
  metaGrid.className = "studio-field-grid";
  metaGrid.appendChild(makeField("Binding", makeSelect(BINDINGS, el.binding || "", (v) => update({ binding: v || undefined }), "Data binding")));
  metaGrid.appendChild(makeField("Accent", makeSelect(ACCENTS, el.accent || "cyan", (v) => update({ accent: v }), "Accent color")));
  metaGrid.appendChild(makeField("Style", makeSelect(STYLES, el.style || "secondary", (v) => update({ style: v }), "Button style")));
  metaGrid.appendChild(makeField("Text Size", makeSelect(["1", "2", "3"], String(el.textSize || 1), (v) => update({ textSize: Number(v) }), "Text scale")));
  frag.appendChild(metaGrid);

  // Radius & Step
  const optGrid = document.createElement("div");
  optGrid.className = "studio-field-grid";
  const radInp = document.createElement("input");
  radInp.type = "number";
  radInp.className = "meta-input tabular-num";
  radInp.value = String(el.radius ?? 0);
  radInp.addEventListener("change", () => update({ radius: Math.max(0, Number.parseInt(radInp.value, 10) || 0) }));
  optGrid.appendChild(makeField("Radius", radInp));

  const stepInp = document.createElement("input");
  stepInp.type = "number";
  stepInp.className = "meta-input tabular-num";
  stepInp.value = String(el.step ?? 15);
  stepInp.addEventListener("change", () => update({ step: Math.max(1, Math.min(50, Number.parseInt(stepInp.value, 10) || 15)) }));
  optGrid.appendChild(makeField("Step", stepInp));
  frag.appendChild(optGrid);

  // Mood visibility checkboxes
  const moodWrap = document.createElement("div");
  moodWrap.className = "studio-field";
  const moodLbl = document.createElement("span");
  moodLbl.className = "mono-meta";
  moodLbl.textContent = "Visible in Moods (empty = all)";
  const checks = document.createElement("div");
  checks.className = "studio-mood-checks";
  const currentMoods = new Set(el.visibleInMoods || []);
  for (const m of MOODS) {
    const lbl = document.createElement("label");
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = currentMoods.has(m);
    cb.addEventListener("change", () => {
      const next = new Set(store.getSelectedElement()?.visibleInMoods || []);
      if (cb.checked) next.add(m);
      else next.delete(m);
      update({ visibleInMoods: next.size > 0 ? Array.from(next) : undefined });
    });
    const txt = document.createElement("span");
    txt.textContent = m;
    lbl.append(cb, txt);
    checks.appendChild(lbl);
  }
  moodWrap.append(moodLbl, checks);
  frag.appendChild(moodWrap);

  containerEl.replaceChildren(frag);
}

export function renderLintPanel(listEl, badgeEl, issues, store) {
  if (badgeEl) {
    const errs = issues.filter((i) => i.severity === "error").length;
    const warns = issues.length - errs;
    badgeEl.textContent = errs > 0 ? `${errs} err · ${warns} warn` : `${warns} warn`;
  }
  if (!listEl) return;
  const frag = document.createDocumentFragment();
  if (issues.length === 0) {
    const li = document.createElement("li");
    li.className = "studio-lint-ok mono-meta";
    li.textContent = "All ergonomic checks pass.";
    frag.appendChild(li);
  } else {
    for (const iss of issues) {
      const li = document.createElement("li");
      li.className = `studio-lint-item ${iss.severity}`;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = `[${iss.code}] ${iss.message}`;
      btn.addEventListener("click", () => {
        const scr = store.getActiveScreen();
        if (scr?.elements.some((e) => e.id === iss.elementId)) store.selectElement(iss.elementId);
      });
      li.appendChild(btn);
      frag.appendChild(li);
    }
  }
  listEl.replaceChildren(frag);
}
