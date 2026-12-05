const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyAddress, normalizeOrigin } = require('../lib/networkPolicy');

test('normalizes request origins without retaining paths, queries, or credentials', () => {
  assert.equal(normalizeOrigin('https://API.example.test:443/v1?q=1'), 'https://api.example.test');
  assert.equal(normalizeOrigin('http://user:pass@example.test'), '');
  assert.equal(normalizeOrigin('file:///tmp/x'), '');
});

test('classifies private, loopback, link-local, and public addresses', () => {
  assert.equal(classifyAddress('127.0.0.2'), 'loopback');
  assert.equal(classifyAddress('::ffff:127.0.0.1'), 'loopback');
  assert.equal(classifyAddress('::ffff:a9fe:a9fe'), 'link-local');
  assert.equal(classifyAddress('0:0:0:0:0:ffff:0a00:0001'), 'private');
  assert.equal(classifyAddress('10.0.0.2'), 'private');
  assert.equal(classifyAddress('192.168.1.10'), 'private');
  assert.equal(classifyAddress('fc00::1'), 'private');
  assert.equal(classifyAddress('169.254.169.254'), 'link-local');
  assert.equal(classifyAddress('0.0.0.0'), 'unspecified');
  assert.equal(classifyAddress('224.0.0.1'), 'multicast');
  assert.equal(classifyAddress('8.8.8.8'), 'public');
});
