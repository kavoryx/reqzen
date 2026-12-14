'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createCapture, prune } = require('../lib/largeResponse');
const { send } = require('../lib/httpRun');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-large-'));

test('a small response stays in memory and has no file', () => {
  const dir = tmp();
  const capture = createCapture({ dir, inlineLimit: 100 });
  capture.add(Buffer.from('hello '));
  capture.add(Buffer.from('world'));
  const result = capture.finish();
  assert.equal(result.body, 'hello world');
  assert.equal(result.large, undefined);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('a large response goes to an owner-only file and keeps the first and last part', () => {
  const dir = tmp();
  const capture = createCapture({ dir, inlineLimit: 50, previewBytes: 20 });
  const text = 'A'.repeat(30) + 'M'.repeat(100) + 'Z'.repeat(30);
  for (let i = 0; i < text.length; i += 17) capture.add(Buffer.from(text.slice(i, i + 17)));
  const result = capture.finish('json');
  assert.equal(result.body, 'A'.repeat(20));
  assert.equal(result.large.tail, 'Z'.repeat(20));
  assert.equal(result.large.totalBytes, text.length);
  assert.ok(result.large.file.endsWith('.json'));
  assert.equal(fs.readFileSync(result.large.file, 'utf8'), text);
  if (process.platform !== 'win32') assert.equal(fs.statSync(result.large.file).mode & 0o777, 0o600);
});

test('a preview never ends or starts in the middle of a character', () => {
  const dir = tmp();
  const capture = createCapture({ dir, inlineLimit: 4, previewBytes: 7 });
  capture.add(Buffer.from('€€€€€€€€€€'));
  const result = capture.finish();
  assert.equal(result.body, '€€');
  assert.equal(result.large.tail, '€€');
});

test('past the hard limit add says stop, and discard removes the file', () => {
  const dir = tmp();
  const capture = createCapture({ dir, inlineLimit: 5, maxFileBytes: 30 });
  assert.equal(capture.add(Buffer.alloc(20)), true);
  assert.equal(capture.add(Buffer.alloc(20)), false);
  capture.discard();
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('prune keeps only the newest files', () => {
  const dir = tmp();
  for (let i = 0; i < 8; i += 1) {
    const file = path.join(dir, `f${i}.txt`);
    fs.writeFileSync(file, 'x');
    fs.utimesSync(file, new Date(Date.now() - (8 - i) * 1000), new Date(Date.now() - (8 - i) * 1000));
  }
  prune(dir);
  assert.equal(fs.readdirSync(dir).length, 5);
});

test('send returns a small body whole and a large one as a preview with a file', async () => {
  const big = 'x'.repeat(2 * 1024 * 1024 + 500);
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(req.url === '/big' ? big : '{"ok":true}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const policy = { origin: base, allowPrivate: true };
  try {
    const small = await send({ method: 'GET', url: `${base}/small`, headers: {}, policy });
    assert.equal(small.body, '{"ok":true}');
    assert.equal(small.large, undefined);
    const large = await send({ method: 'GET', url: `${base}/big`, headers: {}, policy });
    assert.equal(large.large.totalBytes, big.length);
    assert.equal(large.body.length, 1024 * 1024);
    assert.equal(fs.readFileSync(large.large.file, 'utf8'), big);
    fs.unlinkSync(large.large.file);
  } finally { server.close(); }
});
