// Remembers the window's size, position and maximised state between runs (step S52).
// The pure parts (sanitise, capture, fit to displays) are tested without Electron; the store only reads and writes one file.

const fs = require('fs');
const path = require('path');
const { atomicWriteFileSync } = require('./storage/atomicWrite');

const DEFAULTS = { width: 1280, height: 860 };
// Small enough for a half-screen window or a small laptop; the layout has breakpoints well below this (responsive.css).
const MIN = { width: 800, height: 520 };
const MAX_SIZE = 20000;

const isInt = (value) => Number.isFinite(value) && Math.abs(value) < 1e6;

/** Saved state from untrusted file contents: only known, sane fields survive. */
function sanitizeState(saved) {
  const source = saved && typeof saved === 'object' ? saved : {};
  const out = { width: DEFAULTS.width, height: DEFAULTS.height, maximized: source.maximized === true };
  if (isInt(source.width) && source.width >= 1 && source.width <= MAX_SIZE) out.width = Math.round(source.width);
  if (isInt(source.height) && source.height >= 1 && source.height <= MAX_SIZE) out.height = Math.round(source.height);
  if (isInt(source.x) && isInt(source.y)) { out.x = Math.round(source.x); out.y = Math.round(source.y); }
  return out;
}

const overlap = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
const overlapY = (a, b) => Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/**
 * Fits the window inside the work area with the largest overlap. An off-screen window is centred on the
 * primary display. `displays` are work areas with the primary display first: [{x, y, width, height}].
 */
function fitToDisplays(state, displays) {
  const fitted = { ...state };
  const areas = (Array.isArray(displays) ? displays : []).filter((d) => d && isInt(d.x) && isInt(d.y) && isInt(d.width) && isInt(d.height) && d.width > 0 && d.height > 0);
  if (!areas.length) return fitted;
  let area = areas[0];
  if (fitted.x !== undefined && fitted.y !== undefined) {
    const rect = { x: fitted.x, y: fitted.y, width: fitted.width, height: fitted.height };
    let largestOverlap = 0;
    for (const candidate of areas) {
      const size = overlap(rect, candidate) * overlapY(rect, candidate);
      if (size > largestOverlap) { area = candidate; largestOverlap = size; }
    }
    if (!largestOverlap) { delete fitted.x; delete fitted.y; }
  }
  fitted.width = Math.min(Math.max(fitted.width, MIN.width), area.width);
  fitted.height = Math.min(Math.max(fitted.height, MIN.height), area.height);
  if (fitted.x !== undefined && fitted.y !== undefined) {
    fitted.x = Math.max(area.x, Math.min(fitted.x, area.x + area.width - fitted.width));
    fitted.y = Math.max(area.y, Math.min(fitted.y, area.y + area.height - fitted.height));
  }
  return fitted;
}

/** What to save from a live window. A maximised or full-screen window keeps its last normal size. */
function captureState(previous, { bounds, maximized, fullScreen }) {
  const base = sanitizeState(previous);
  if (maximized || fullScreen) return { ...base, maximized: !!maximized };
  return sanitizeState({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, maximized: false });
}

/** Reads and writes the state file. A missing or damaged file is the same as no saved state. */
function createWindowStateStore({ file, fsImpl = fs, delayMs = 400, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let pending = null;
  let timer = null;
  const read = () => {
    try { return sanitizeState(JSON.parse(fsImpl.readFileSync(file, 'utf8'))); } catch { return sanitizeState(null); }
  };
  const write = (state) => {
    try {
      fsImpl.mkdirSync(path.dirname(file), { recursive: true });
      atomicWriteFileSync(file, JSON.stringify(sanitizeState(state)), { fsImpl });
    } catch { /* losing the window position is never worth an error */ }
  };
  return {
    read,
    /** Saves soon, and only the last call within the delay. */
    save(state) {
      pending = state;
      if (timer) clearTimer(timer);
      timer = setTimer(() => { timer = null; const next = pending; pending = null; if (next) write(next); }, delayMs);
    },
    /** Saves now, for closing. */
    flush() {
      if (timer) { clearTimer(timer); timer = null; }
      const next = pending;
      pending = null;
      if (next) write(next);
    },
  };
}

module.exports = { DEFAULTS, MIN, sanitizeState, fitToDisplays, captureState, createWindowStateStore };
