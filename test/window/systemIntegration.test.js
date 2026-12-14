const test = require('node:test');
const assert = require('node:assert/strict');
const { notificationText, shouldNotify, createNotifier, createProgress, createRecents, track, KINDS } = require('../../lib/systemIntegration');

const win = (focused, destroyed = false) => ({ isFocused: () => focused, isDestroyed: () => destroyed, bars: [], setProgressBar(v, o) { this.bars.push([v, o]); } });

function fakeNotification({ supported = true } = {}) {
  const shown = [];
  class N { constructor(o) { this.o = o; this.handlers = {}; } on(e, f) { this.handlers[e] = f; } show() { shown.push(this); } static isSupported() { return supported; } }
  return { N, shown };
}

test('notification text is fixed: only what finished and how, never a name, path or address', () => {
  for (const kind of Object.keys(KINDS)) {
    for (const ok of [true, false]) {
      const t = notificationText(kind, ok);
      assert.ok(t.title.length > 3 && t.body.length > 3);
      assert.doesNotMatch(`${t.title} ${t.body}`, /[\\/:@]|https?|token|password|\d{3,}/i);
    }
  }
  assert.equal(notificationText('bogus', true), null);
  assert.notEqual(notificationText('scan', true).title, notificationText('scan', false).title);
});

test('a notification needs: switched on, supported by the system, and no Reqzen window focused', () => {
  assert.equal(shouldNotify({ enabled: true, supported: true, anyWindowFocused: false }), true);
  assert.equal(shouldNotify({ enabled: false, supported: true, anyWindowFocused: false }), false);
  assert.equal(shouldNotify({ enabled: true, supported: false, anyWindowFocused: false }), false);
  assert.equal(shouldNotify({ enabled: true, supported: true, anyWindowFocused: true }), false);
});

test('the notifier shows nothing while a window has focus, and one when none has; clicking brings the app forward', () => {
  const { N, shown } = fakeNotification();
  let clicked = 0;
  const windows = [win(true)];
  const notifier = createNotifier({ Notification: N, getWindows: () => windows, isEnabled: () => true, onClick: () => { clicked += 1; } });
  assert.equal(notifier.notify('scan', true), false);
  assert.equal(shown.length, 0);
  windows[0] = win(false);
  assert.equal(notifier.notify('scan', true), true);
  assert.equal(shown.length, 1);
  shown[0].handlers.click();
  assert.equal(clicked, 1);
});

test('a destroyed window does not count as focused; an unsupported system, a disabled setting and a broken Notification never throw', () => {
  const { N, shown } = fakeNotification();
  assert.equal(createNotifier({ Notification: N, getWindows: () => [win(true, true)], isEnabled: () => true }).notify('flow', true), true);
  assert.equal(shown.length, 1);
  assert.equal(createNotifier({ Notification: fakeNotification({ supported: false }).N, getWindows: () => [], isEnabled: () => true }).notify('flow', true), false);
  assert.equal(createNotifier({ Notification: N, getWindows: () => [], isEnabled: () => false }).notify('flow', true), false);
  assert.equal(createNotifier({ Notification: null, getWindows: () => [], isEnabled: () => true }).notify('flow', true), false);
  class Broken { static isSupported() { return true; } constructor() { throw new Error('x'); } }
  assert.equal(createNotifier({ Notification: Broken, getWindows: () => [], isEnabled: () => true }).notify('flow', true), false);
});

test('progress: unknown length shows an indeterminate bar, known tasks average, the last finish removes the bar', () => {
  const w = win(false);
  const progress = createProgress({ getWindows: () => [w] });
  progress.start('a');
  assert.deepEqual(w.bars.at(-1), [2, { mode: 'indeterminate' }]);
  progress.update('a', 0.5);
  assert.deepEqual(w.bars.at(-1), [0.5, undefined]);
  progress.start('b', 1);
  assert.deepEqual(w.bars.at(-1), [0.75, undefined]);
  progress.finish('a');
  assert.equal(progress.active, 1);
  assert.deepEqual(w.bars.at(-1), [1, undefined]);
  progress.finish('b');
  assert.deepEqual(w.bars.at(-1), [-1, undefined]);
  progress.update('missing', 0.3);
  assert.equal(progress.active, 0);
  progress.start('c', 7);
  assert.equal(w.bars.at(-1)[0], 1);
});

test('recent folders: only real absolute folders are added', () => {
  const added = [];
  const app = { addRecentDocument: (p) => added.push(p), clearRecentDocuments: () => added.push('cleared') };
  const fs = { statSync: (p) => { if (p === '/missing') throw new Error('no'); return { isDirectory: () => p !== '/a-file' }; } };
  const recents = createRecents({ app, fs });
  assert.equal(recents.add('/projects/shop'), true);
  assert.equal(recents.add('/a-file'), false);
  assert.equal(recents.add('/missing'), false);
  assert.equal(recents.add('relative/path'), false);
  assert.equal(recents.add(''), false);
  assert.equal(recents.add(null), false);
  recents.clear();
  assert.deepEqual(added, ['/projects/shop', 'cleared']);
});

test('track: progress follows the task and the notification follows the outcome, also when it throws', async () => {
  const events = [];
  const deps = { progress: { start: (id) => events.push(`start ${id}`), finish: (id) => events.push(`finish ${id}`) }, notifier: { notify: (k, ok) => events.push(`notify ${k} ${ok}`) } };
  assert.deepEqual(await track(deps, 'scan', 's1', async () => ({ ok: true })), { ok: true });
  assert.deepEqual(await track(deps, 'scan', 's2', async () => ({ ok: false })), { ok: false });
  await assert.rejects(track(deps, 'flow', 'f1', async () => { throw new Error('boom'); }), /boom/);
  assert.deepEqual(events, ['start s1', 'notify scan true', 'finish s1', 'start s2', 'notify scan false', 'finish s2', 'start f1', 'notify flow false', 'finish f1']);
});
