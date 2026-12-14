const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { sanitizeState, fitToDisplays, captureState, createWindowStateStore, DEFAULTS } = require('../../lib/windowState');

const screen = { x: 0, y: 0, width: 1920, height: 1080 };

test('nothing saved gives the default size and no position', () => {
  for (const input of [null, undefined, 'x', 5, [], {}]) assert.deepEqual(sanitizeState(input), { ...DEFAULTS, maximized: false });
});

test('only sane numbers survive: too small, too large and non-numbers fall back', () => {
  const s = sanitizeState({ width: 0, height: 99999999, x: 'a', y: 5, maximized: 'yes' });
  assert.equal(s.width, DEFAULTS.width);
  assert.equal(s.height, DEFAULTS.height);
  assert.equal(s.x, undefined);
  assert.equal(s.maximized, false);
  assert.deepEqual(sanitizeState({ width: 1400.4, height: 900, x: -20, y: 30, maximized: true }), { width: 1400, height: 900, x: -20, y: 30, maximized: true });
});

test('a window that is on a display stays where it was', () => {
  const s = sanitizeState({ width: 1200, height: 800, x: 100, y: 100 });
  assert.deepEqual(fitToDisplays(s, [screen]), s);
});

test('a window left on an unplugged monitor loses its position and is shrunk to the display', () => {
  const s = sanitizeState({ width: 2400, height: 1400, x: 4000, y: 100 });
  const fitted = fitToDisplays(s, [screen]);
  assert.equal(fitted.x, undefined);
  assert.equal(fitted.y, undefined);
  assert.equal(fitted.width, 1920);
  assert.equal(fitted.height, 1080);
});

test('partially visible windows are moved fully inside the work area', () => {
  const fitted = fitToDisplays(sanitizeState({ width: 1200, height: 800, x: 1800, y: -50 }), [screen]);
  assert.deepEqual(fitted, { width: 1200, height: 800, x: 720, y: 0, maximized: false });
});

test('a second display is honoured', () => {
  const second = { x: -1280, y: 40, width: 1280, height: 760 };
  assert.deepEqual(fitToDisplays(sanitizeState({ width: 1400, height: 900, x: -1100, y: 50 }), [screen, second]),
    { width: 1280, height: 760, x: -1280, y: 40, maximized: false });
  assert.equal(fitToDisplays(sanitizeState({ width: 1200, height: 800, x: -200, y: 50 }), [screen, second]).x, 0);
});

test('default and restored sizes fit small work areas, including those below the usual minimum', () => {
  const small = { x: 20, y: 30, width: 800, height: 480 };
  assert.deepEqual(fitToDisplays(sanitizeState(null), [small]), { width: 800, height: 480, maximized: false });
  assert.deepEqual(fitToDisplays(sanitizeState({ width: 1400, height: 900, x: 50, y: 50, maximized: true }), [small]),
    { width: 800, height: 480, x: 20, y: 30, maximized: true });
  const saved = captureState(null, { bounds: { x: 20, y: 30, width: 800, height: 480 }, maximized: false, fullScreen: false });
  assert.deepEqual(fitToDisplays(saved, [small]), saved);
  assert.deepEqual(fitToDisplays(saved, [screen]), { ...saved, width: 1024, height: 520 });
  assert.deepEqual(fitToDisplays(sanitizeState(null), []), sanitizeState(null));
});

test('maximised and full-screen windows keep their last normal size', () => {
  const previous = { width: 1300, height: 850, x: 10, y: 20, maximized: false };
  const max = captureState(previous, { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, maximized: true, fullScreen: false });
  assert.deepEqual(max, { width: 1300, height: 850, x: 10, y: 20, maximized: true });
  const normal = captureState(max, { bounds: { x: 5, y: 6, width: 1100, height: 700 }, maximized: false, fullScreen: false });
  assert.deepEqual(normal, { width: 1100, height: 700, x: 5, y: 6, maximized: false });
});

test('the store round-trips, ignores a damaged file, saves only the last call, and flush writes at once', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-ws-'));
  const file = path.join(dir, 'sub', 'window-state.json');
  let task = null;
  const store = createWindowStateStore({ file, setTimer: (fn) => { task = fn; return 1; }, clearTimer: () => { task = null; } });
  assert.deepEqual(store.read(), { ...DEFAULTS, maximized: false });
  store.save({ width: 1100, height: 700 });
  store.save({ width: 1500, height: 900, x: 1, y: 2 });
  assert.ok(!fs.existsSync(file), 'nothing is written until the delay passes');
  task();
  assert.deepEqual(store.read(), { width: 1500, height: 900, x: 1, y: 2, maximized: false });
  store.save({ width: 1200, height: 800 });
  store.flush();
  assert.equal(store.read().width, 1200);
  fs.writeFileSync(file, '{not json');
  assert.deepEqual(store.read(), { ...DEFAULTS, maximized: false });
  fs.rmSync(dir, { recursive: true, force: true });
});
