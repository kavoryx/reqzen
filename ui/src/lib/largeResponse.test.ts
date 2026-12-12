import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatBytes, largeNotice, largePreviewText, readLargeResponse } from './largeResponse.ts';

test('a response without a large block is not treated as large', () => {
  assert.equal(readLargeResponse({ body: 'x' }), null);
  assert.equal(readLargeResponse(null), null);
  assert.equal(readLargeResponse({ large: { id: 5 } }), null);
});

test('sizes read in plain units', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(3 * 1024 * 1024), '3.0 MB');
});

test('the preview joins the first and last part with a visible gap', () => {
  const large = readLargeResponse({ large: { id: 'a', totalBytes: 3 * 1024 * 1024, previewBytes: 1024 * 1024, tail: 'END' } });
  assert.ok(large);
  const text = largePreviewText('START', large);
  assert.ok(text.startsWith('START'));
  assert.ok(text.endsWith('END'));
  assert.match(text, /not shown/);
  assert.match(largeNotice(large), /Large response \(3\.0 MB\)\. Showing the first and last 1\.0 MB\./);
});
