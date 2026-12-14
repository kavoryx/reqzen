'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const transcript = require('../../lib/chat/transcript');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-chat-'));
const DAY = 24 * 60 * 60 * 1000;

test('entries are stored in order and read back', () => {
  const dir = tmp();
  transcript.append(dir, 'session-0001', { role: 'user', text: 'list items' }, { now: 1000 });
  transcript.append(dir, 'session-0001', { role: 'agent', kind: 'candidates', text: 'Found 2 APIs.', data: { count: 2 } }, { now: 2000 });
  const t = transcript.load(dir, 'session-0001');
  assert.equal(t.entries.length, 2);
  assert.deepEqual(t.entries.map((e) => e.role), ['user', 'agent']);
  assert.deepEqual(t.entries[1].data, { count: 2 });
  assert.equal(t.createdAt, new Date(1000).toISOString());
  assert.equal(t.updatedAt, new Date(2000).toISOString());
  assert.equal(transcript.load(dir, 'missing-0001'), null);
});

test('secrets in text and data are redacted before they reach the disk', () => {
  const dir = tmp();
  transcript.append(dir, 'session-0002', {
    role: 'user',
    text: 'use Authorization: Bearer abcdef123456.ghi and token=ZZZ-secret-9999',
    data: { password: 'hunter2', note: 'ok', nested: { apiKey: 'k-12345', list: ['Bearer abc.def.ghi'] } },
  });
  const raw = fs.readFileSync(path.join(dir, 'session-0002.json'), 'utf8');
  for (const leaked of ['abcdef123456', 'ZZZ-secret-9999', 'hunter2', 'k-12345', 'abc.def.ghi']) assert.equal(raw.includes(leaked), false, `${leaked} reached the file`);
  assert.match(raw, /\[REDACTED\]/);
  assert.match(raw, /"note":"ok"/);
});

test('email addresses and user names pass through the transcript unchanged', () => {
  const dir = tmp();
  transcript.append(dir, 'session-0003', { role: 'user', text: 'send it to dev@example.test for Sam' });
  assert.match(transcript.load(dir, 'session-0003').entries[0].text, /dev@example\.test for Sam/);
});

test('a session id cannot reach another file', () => {
  const dir = tmp();
  for (const bad of ['../evil', '..', 'a/b', 'short', '', 'x'.repeat(65), 'has space1', 'name.json', null, undefined, 7]) {
    assert.throws(() => transcript.append(dir, bad, { role: 'user', text: 'x' }), /session id/, String(bad));
    assert.throws(() => transcript.load(dir, bad), /session id/);
    assert.throws(() => transcript.remove(dir, bad), /session id/);
  }
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('bad entries are refused; long text, deep data and a huge data object are bounded', () => {
  const dir = tmp();
  assert.throws(() => transcript.append(dir, 'session-0004', null), /object/);
  assert.throws(() => transcript.append(dir, 'session-0004', { role: 'bot', text: 'x' }), /role/);
  const e = transcript.append(dir, 'session-0004', { role: 'agent', kind: 'bad kind!!', text: 'y'.repeat(9000), data: { a: { b: { c: { d: { e: 1 } } } }, big: 'z'.repeat(9000) } });
  assert.equal(e.text.length, transcript.MAX_TEXT);
  assert.equal(e.kind, 'badkind');
  assert.ok(JSON.stringify(e.data).length < 8000);
  assert.equal(JSON.stringify(e.data).includes('"e":1'), false);
});

test('a prototype-polluting key in data is ignored', () => {
  const dir = tmp();
  const data = JSON.parse('{"__proto__": {"polluted": true}, "ok": 1}');
  transcript.append(dir, 'session-0005', { role: 'agent', text: 'x', data });
  assert.equal({}.polluted, undefined);
  assert.deepEqual(transcript.load(dir, 'session-0005').entries[0].data, { ok: 1 });
});

test('a session keeps its newest 500 entries', () => {
  const dir = tmp();
  for (let i = 0; i < 505; i += 1) transcript.append(dir, 'session-0006', { role: 'user', text: `m${i}` }, { now: i });
  const t = transcript.load(dir, 'session-0006');
  assert.equal(t.entries.length, 500);
  assert.equal(t.entries[0].text, 'm5');
  assert.equal(t.entries[499].text, 'm504');
});

test('list is newest first with a title from the first user message; damaged and foreign files are skipped', () => {
  const dir = tmp();
  transcript.append(dir, 'session-aaaa', { role: 'user', text: 'first conversation' }, { now: 1000 });
  transcript.append(dir, 'session-bbbb', { role: 'user', text: 'second conversation' }, { now: 5000 });
  fs.writeFileSync(path.join(dir, 'session-cccc.json'), '{not json');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'hi');
  fs.writeFileSync(path.join(dir, 'x.json'), '{}');
  const listed = transcript.list(dir);
  assert.deepEqual(listed.map((s) => s.sessionId), ['session-bbbb', 'session-aaaa']);
  assert.equal(listed[0].title, 'second conversation');
  assert.equal(listed[0].count, 1);
  assert.deepEqual(transcript.list(path.join(dir, 'nope')), []);
});

test('prune removes old sessions and keeps only the newest N', () => {
  const dir = tmp();
  const now = 100 * DAY;
  transcript.append(dir, 'session-old1', { role: 'user', text: 'old' }, { now: now - 40 * DAY });
  transcript.append(dir, 'session-mid1', { role: 'user', text: 'mid' }, { now: now - 5 * DAY });
  transcript.append(dir, 'session-new1', { role: 'user', text: 'new' }, { now: now - 1 * DAY });
  assert.deepEqual(transcript.prune(dir, { retentionDays: 30, maxSessions: 50 }, now), ['session-old1']);
  assert.deepEqual(transcript.prune(dir, { retentionDays: 30, maxSessions: 1 }, now), ['session-mid1']);
  assert.deepEqual(transcript.list(dir).map((s) => s.sessionId), ['session-new1']);
  assert.deepEqual(transcript.prune(dir, { retentionDays: 0 }, now), ['session-new1']);
});

test('remove deletes one session and reports whether it existed', () => {
  const dir = tmp();
  transcript.append(dir, 'session-0007', { role: 'user', text: 'x' });
  assert.equal(transcript.remove(dir, 'session-0007'), true);
  assert.equal(transcript.remove(dir, 'session-0007'), false);
  assert.equal(transcript.load(dir, 'session-0007'), null);
});

test('files are written for the owner only', { skip: process.platform === 'win32' }, () => {
  const dir = tmp();
  transcript.append(dir, 'session-0008', { role: 'user', text: 'x' });
  assert.equal(fs.statSync(path.join(dir, 'session-0008.json')).mode & 0o077, 0);
});
