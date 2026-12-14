const test = require('node:test');
const assert = require('node:assert/strict');
const { redactForModel, looksLikeSecret, MASK } = require('../lib/redaction');

// Fake values only.
const JWT = [
  Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url'),
  Buffer.from(JSON.stringify({ sub: 'fake' })).toString('base64url'),
  Buffer.from('signature-fake').toString('base64url'),
].join('.');
const HIGH = 'Zk3pQ9xLw2Vb7NcT4yRm8HdS1aGf5JeU';

test('strings: bearer, basic, jwt, provider keys, key=value, high entropy', () => {
  const out = redactForModel(`Authorization: Bearer abc.def-123 basic dXNlcjpwYXNz jwt ${JWT} key sk-fakefakefakefakefake1 AKIAFAKEFAKEFAKEFAKE pass password=hunter2 blob ${HIGH}`);
  for (const leak of ['abc.def-123', 'dXNlcjpwYXNz', JWT, 'sk-fakefakefakefakefake1', 'AKIAFAKEFAKEFAKEFAKE', 'hunter2', HIGH]) assert.ok(!out.includes(leak), `leaked ${leak}`);
});

test('registered and passed secrets are removed, longest first', () => {
  assert.equal(redactForModel('a my-secret-value-long b my-secret c', { secrets: ['my-secret', 'my-secret-value-long'] }), `a ${MASK} b ${MASK} c`);
});

test('nested shape is kept; sensitive keys always masked', () => {
  const input = { url: '/x', headers: { Authorization: 'plain-value', 'X-Trace': 'ok' }, list: [{ password: 'p', name: 'n' }], n: 1, flag: true, none: null, apiKey: '' };
  assert.deepEqual(redactForModel(input), { url: '/x', headers: { Authorization: MASK, 'X-Trace': 'ok' }, list: [{ password: MASK, name: 'n' }], n: 1, flag: true, none: null, apiKey: '' });
  assert.equal(input.headers.Authorization, 'plain-value');
});

test('extra patterns apply', () => assert.equal(redactForModel('id ACME-9912', { extraPatterns: [/ACME-\d+/] }), `id ${MASK}`));

test('readable values stay readable (false-positive set)', () => {
  const keep = [
    '3f2b8c1e-9d4a-4b7e-8a61-0c5d2e7f9a10',
    'd41d8cd98f00b204e9800998ecf8427e',
    'da39a3ee5e6b4b0d3255bfef95601890afd80709',
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    '/api/v1/organizationMembershipSettings/{organizationId}',
    'createOrganizationMembershipRequest',
    'GET /items/{itemId}/children?limit=20',
    'application/vnd.example.v2+json',
  ];
  for (const text of keep) assert.equal(redactForModel(text), text);
  assert.equal(looksLikeSecret(HIGH), true);
});

test('cyclic or very deep input does not hang', () => {
  let deep = 'x'; for (let i = 0; i < 40; i += 1) deep = { a: deep };
  assert.ok(JSON.stringify(redactForModel(deep)).includes(MASK));
});
