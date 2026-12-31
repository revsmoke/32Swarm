/**
 * 32Swarm Face Studio state store, Undo/Redo history, and element factory.
 */

const MAX_HISTORY = 50;
const MAX_ELEMENTS = 16;
const MAX_SCREENS = 8;

function clone(val) {
  return JSON.parse(JSON.stringify(val));
}

export function createStudioState() {
  const listeners = new Set();
  const state = {
    profiles: {},
    deviceId: "orb_amoled_175",
    project: null,
    selectedElementId: null,
    zoom: "1.25",
    snapGrid: 4,
    previewRev: 0,
    dirty: false,
    undoStack: [],
    redoStack: [],
  };

  function emit(reason = "change") {
    for (const cb of listeners) cb(state, reason);
  }

  function getProfile() {
    return state.profiles[state.deviceId] || null;
  }

  function getActiveScreen() {
    if (!state.project) return null;
    return (
      state.project.screens.find((s) => s.id === state.project.activeScreenId) ||
      state.project.screens[0] ||
      null
    );
  }

  function getSelectedElement() {
    const scr = getActiveScreen();
    if (!scr || !state.selectedElementId) return null;
    return scr.elements.find((e) => e.id === state.selectedElementId) || null;
  }

  function pushUndo() {
    if (!state.project) return;
    state.undoStack.push(clone(state.project));
    if (state.undoStack.length > MAX_HISTORY) state.undoStack.shift();
    state.redoStack.length = 0;
  }

  function setProfiles(list) {
    state.profiles = {};
    for (const p of list) state.profiles[p.deviceId] = p;
    emit("profiles");
  }

  function loadProject(project, previewRev = 0) {
    state.deviceId = project.deviceId;
    state.project = clone(project);
    state.previewRev = previewRev;
    state.dirty = false;
    state.undoStack.length = 0;
    state.redoStack.length = 0;
    const scr = getActiveScreen();
    state.selectedElementId = scr?.elements[0]?.id ?? null;
    emit("load");
  }

  function selectScreen(screenId) {
    if (!state.project) return;
    const found = state.project.screens.find((s) => s.id === screenId);
    if (!found) return;
    state.project.activeScreenId = found.id;
    state.selectedElementId = found.elements[0]?.id ?? null;
    state.dirty = true;
    emit("screen");
  }

  function selectElement(elId) {
    if (state.selectedElementId === elId) return;
    state.selectedElementId = elId;
    emit("select");
  }

  function mutateProject(fn, { recordUndo = true, reason = "mutate" } = {}) {
    if (!state.project) return;
    if (recordUndo) pushUndo();
    fn(state.project);
    state.project.updatedMs = Date.now();
    state.dirty = true;
    emit(reason);
  }

  function addElement(kind) {
    const scr = getActiveScreen();
    const prof = getProfile();
    if (!scr || !prof || scr.elements.length >= MAX_ELEMENTS) return null;
    const cx = Math.round(prof.width / 2);
    const cy = Math.round(prof.height / 2);
    const minH = Math.max(20, prof.minTouchPx || 24);
    const presets = {
      face: { w: Math.min(160, Math.round(prof.width * 0.45)), h: Math.min(110, Math.round(prof.height * 0.38)), binding: "mood", accent: "cyan", interactive: false },
      arc: { w: prof.width - 18, h: prof.height - 18, radius: Math.round(prof.width / 2) - 9, startDeg: 210, endDeg: 330, thickness: 8, accent: "emerald", binding: "battery", interactive: false },
      orbital_ring: { w: prof.width - 94, h: prof.height - 94, radius: Math.round(prof.width / 2) - 47, accent: "cyan", binding: "tiles", interactive: true },
      pill_button: { w: Math.min(136, Math.round(prof.width * 0.42)), h: Math.max(minH, 54), label: "Action", actionId: "speak", style: "primary", accent: "cyan", textSize: prof.width >= 300 ? 2 : 1, radius: 24, interactive: true },
      stepper: { w: Math.min(280, prof.width - 80), h: Math.max(minH, 56), label: "BRI", actionId: "brightness", accent: "amber", textSize: 2, radius: 18, step: 15, binding: "brightness", interactive: true },
      text: { w: Math.min(200, prof.width - 20), h: 26, label: "Label", textSize: prof.width >= 300 ? 2 : 1, accent: "white", interactive: false },
      metric: { w: Math.min(136, Math.round(prof.width * 0.42)), h: 54, label: "KPI", sublabel: "100%", accent: "emerald", textSize: prof.width >= 300 ? 2 : 1, radius: 10, interactive: false },
      clock: { w: Math.min(260, prof.width - 40), h: 72, label: "12:00", textSize: 3, accent: "white", binding: "time", interactive: false },
      radar: { w: Math.min(280, prof.width - 80), h: Math.min(280, prof.height - 80), radius: 140, accent: "cyan", binding: "tiles", interactive: true },
      toggle: { w: Math.min(220, prof.width - 60), h: Math.max(minH, 54), label: "Chimes", actionId: "widget:chimes", accent: "emerald", textSize: 2, radius: 14, interactive: true },
      panel: { w: Math.min(220, prof.width - 40), h: Math.min(90, Math.round(prof.height * 0.4)), accent: "white", radius: 12, interactive: false },
      dots: { w: 84, h: 14, accent: "cyan", interactive: false },
      slider: { w: Math.min(220, prof.width - 60), h: Math.max(minH, 54), label: "Level", actionId: "brightness", accent: "amber", textSize: 1, radius: 14, interactive: true },
    };
    const base = presets[kind] || { w: 120, h: 48, label: kind, accent: "cyan" };
    let n = scr.elements.length + 1;
    let id = `${kind.slice(0, 12)}_${n}`;
    while (scr.elements.some((e) => e.id === id)) { n += 1; id = `${kind.slice(0, 12)}_${n}`; }
    const el = {
      id,
      kind,
      x: Math.round(cx - base.w / 2),
      y: Math.round(cy - base.h / 2),
      ...base,
    };
    mutateProject(() => {
      scr.elements.push(el);
      state.selectedElementId = el.id;
    }, { reason: "add-element" });
    return el;
  }

  function addScreen() {
    if (!state.project || state.project.screens.length >= MAX_SCREENS) return;
    let n = state.project.screens.length + 1;
    let id = `custom_${n}`;
    while (state.project.screens.some((s) => s.id === id)) { n += 1; id = `custom_${n}`; }
    mutateProject((proj) => {
      proj.screens.push({
        id,
        name: `Custom ${n}`,
        swipeNav: getProfile()?.swipeNav ?? false,
        bg: "black",
        elements: [],
      });
      proj.activeScreenId = id;
      state.selectedElementId = null;
    }, { reason: "add-screen" });
  }

  function duplicateScreen() {
    const scr = getActiveScreen();
    if (!state.project || !scr || state.project.screens.length >= MAX_SCREENS) return;
    let n = state.project.screens.length + 1;
    let id = `${scr.id.slice(0, 10)}_${n}`;
    while (state.project.screens.some((s) => s.id === id)) { n += 1; id = `${scr.id.slice(0, 10)}_${n}`; }
    mutateProject((proj) => {
      const copy = clone(scr);
      copy.id = id;
      copy.name = `${scr.name.slice(0, 18)} Copy`;
      copy.builtIn = false;
      proj.screens.push(copy);
      proj.activeScreenId = id;
      state.selectedElementId = copy.elements[0]?.id ?? null;
    }, { reason: "dup-screen" });
  }

  function deleteScreen() {
    const scr = getActiveScreen();
    if (!state.project || !scr || state.project.screens.length <= 1) return;
    mutateProject((proj) => {
      proj.screens = proj.screens.filter((s) => s.id !== scr.id);
      proj.activeScreenId = proj.screens[0].id;
      state.selectedElementId = proj.screens[0].elements[0]?.id ?? null;
    }, { reason: "del-screen" });
  }

  function deleteSelectedElement() {
    const scr = getActiveScreen();
    if (!scr || !state.selectedElementId) return;
    mutateProject(() => {
      scr.elements = scr.elements.filter((e) => e.id !== state.selectedElementId);
      state.selectedElementId = scr.elements[0]?.id ?? null;
    }, { reason: "del-element" });
  }

  function undo() {
    if (state.undoStack.length === 0 || !state.project) return false;
    state.redoStack.push(clone(state.project));
    state.project = state.undoStack.pop();
    state.dirty = true;
    const scr = getActiveScreen();
    if (!scr?.elements.some((e) => e.id === state.selectedElementId)) {
      state.selectedElementId = scr?.elements[0]?.id ?? null;
    }
    emit("undo");
    return true;
  }

  function redo() {
    if (state.redoStack.length === 0 || !state.project) return false;
    state.undoStack.push(clone(state.project));
    state.project = state.redoStack.pop();
    state.dirty = true;
    const scr = getActiveScreen();
    if (!scr?.elements.some((e) => e.id === state.selectedElementId)) {
      state.selectedElementId = scr?.elements[0]?.id ?? null;
    }
    emit("redo");
    return true;
  }

  return {
    state,
    subscribe(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    emit,
    getProfile,
    getActiveScreen,
    getSelectedElement,
    pushUndo,
    setProfiles,
    loadProject,
    selectScreen,
    selectElement,
    mutateProject,
    addElement,
    addScreen,
    duplicateScreen,
    deleteScreen,
    deleteSelectedElement,
    undo,
    redo,
  };
}
