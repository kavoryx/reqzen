'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCounters } = require('../../lib/activation/counters');

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-counters-'));
  const file = path.join(dir, 'activation.json');
  let t = 1_000_000;
  const counters = createCounters({ file, now: () => t });
  return { counters, file, tick: (ms) => { t += ms; }, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('counters are off by default and record nothing, and nothing is written to disk', () => {
  const s = setup();
  try {
    assert.equal(s.counters.get().enabled, false);
    s.counters.record('call', 'sample');
    assert.equal(s.counters.get().path, null);
    assert.deepEqual(s.counters.get().steps, {});
    assert.equal(fs.existsSync(s.file), false);
  } finally { s.done(); }
});

test('once on, the first time of each step and the first way of starting are kept, with seconds to the first call and first AI message', () => {
  const s = setup();
  try {
    s.counters.setEnabled(true);
    s.tick(20_000); s.counters.record('call', 'sample');
    s.tick(5_000); s.counters.record('call', 'scan'); // the second start and the second call do not replace the first
    s.tick(40_000); s.counters.record('ask');
    const view = s.counters.get();
    assert.equal(view.enabled, true);
    assert.equal(view.path, 'sample');
    assert.equal(view.secondsToFirstCall, 20);
    assert.equal(view.secondsToFirstAiMessage, 65);
    assert.deepEqual(Object.keys(view.steps).sort(), ['ask', 'call']);
  } finally { s.done(); }
});

test('only known steps and ways of starting are accepted, and nothing but times and names is stored', () => {
  const s = setup();
  try {
    s.counters.setEnabled(true);
    s.counters.record('/Users/someone/secret', '/Users/someone/secret');
    s.counters.record('call', 'https://example.test/x');
    const raw = fs.readFileSync(s.file, 'utf8');
    assert.doesNotMatch(raw, /Users|example|secret|http/);
    assert.equal(s.counters.get().path, null);
    assert.equal(typeof s.counters.get().steps.call, 'string');
  } finally { s.done(); }
});

test('turning counting off deletes what was kept, and clear empties it and switches counting off', () => {
  const s = setup();
  try {
    s.counters.setEnabled(true); s.counters.record('scan', 'open');
    assert.equal(s.counters.get().path, 'open');
    s.counters.clear();
    assert.equal(s.counters.get().path, null);
    assert.equal(s.counters.get().enabled, false);
    s.counters.setEnabled(true); s.counters.record('save');
    s.counters.setEnabled(false);
    assert.equal(s.counters.get().enabled, false);
    assert.deepEqual(s.counters.get().steps, {});
  } finally { s.done(); }
});

test('a damaged or hand-edited file reads as off and empty', () => {
  const s = setup();
  try {
    fs.writeFileSync(s.file, '{ not json');
    assert.equal(s.counters.get().enabled, false);
    fs.writeFileSync(s.file, JSON.stringify({ enabled: true, enabledAt: 'x', path: 'bad', steps: { call: 'x', ask: 5, other: 1 } }));
    const view = s.counters.get();
    assert.equal(view.enabled, true);
    assert.equal(view.path, null);
    assert.deepEqual(Object.keys(view.steps), ['ask']);
    assert.equal(view.secondsToFirstCall, null);
  } finally { s.done(); }
});

test('the source has no network access', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'lib', 'activation', 'counters.js'), 'utf8');
  assert.doesNotMatch(source, /require\('(node:)?(http|https|net|dns|child_process)'\)|fetch\(|XMLHttpRequest/);
});
