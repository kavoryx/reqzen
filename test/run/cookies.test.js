const test = require('node:test');
const assert = require('node:assert/strict');
const { createCookieJar, parseSetCookie, originOf } = require('../../lib/run/cookies');

const A = 'https://api.example';
test('a cookie is sent back to the exact origin that set it', () => {
  const jar = createCookieJar();
  jar.store('stg', `${A}/login`, ['sid=abc123; Path=/; HttpOnly']);
  assert.equal(jar.header('stg', `${A}/orders`), 'sid=abc123');
  assert.equal(jar.header('stg', 'https://other.example/orders'), '');
  assert.equal(jar.header('stg', 'https://api.example:8443/orders'), '');
  assert.equal(jar.header('stg', 'http://api.example/orders'), '');
});
test('each environment has its own jar and clearing one leaves the other', () => {
  const jar = createCookieJar();
  jar.store('stg', `${A}/`, ['sid=one']);
  jar.store('prod', `${A}/`, ['sid=two']);
  assert.equal(jar.header('stg', A), 'sid=one');
  assert.equal(jar.header('prod', A), 'sid=two');
  assert.equal(jar.clear('stg'), 1);
  assert.equal(jar.header('stg', A), '');
  assert.equal(jar.header('prod', A), 'sid=two');
  assert.equal(jar.header('none', A), '');
});
test('a Domain attribute never widens a cookie to other hosts', () => {
  const jar = createCookieJar();
  jar.store('stg', `${A}/`, ['sid=x; Domain=example']);
  assert.equal(jar.header('stg', 'https://www.example/'), '');
  assert.equal(jar.header('stg', A), 'sid=x');
});
test('Secure cookies are not sent over plain http, except to loopback, and are not accepted from plain http', () => {
  const jar = createCookieJar();
  jar.store('stg', `${A}/`, ['s=1; Secure']);
  assert.equal(jar.header('stg', 'http://api.example/'), '');
  jar.store('stg', 'http://plain.example/', ['t=1; Secure']);
  assert.equal(jar.list('stg').some((c) => c.name === 't'), false);
  jar.store('stg', 'http://127.0.0.1:3000/', ['l=1; Secure']);
  assert.equal(jar.header('stg', 'http://127.0.0.1:3000/'), 'l=1');
});
test('path matching, default path and longest path first', () => {
  const jar = createCookieJar();
  jar.store('stg', `${A}/shop/login`, ['a=1', 'b=2; Path=/shop/orders']);
  assert.equal(jar.header('stg', `${A}/shop/x`), 'a=1');
  assert.equal(jar.header('stg', `${A}/shop/orders/5`), 'b=2; a=1');
  assert.equal(jar.header('stg', `${A}/shop`), 'a=1');
  assert.equal(jar.header('stg', `${A}/shopping`), '');
});
test('expiry: Max-Age wins over Expires, zero deletes, expired cookies are dropped', () => {
  let now = 1_000_000;
  const jar = createCookieJar({ now: () => now });
  jar.store('stg', `${A}/`, ['a=1; Max-Age=10', 'b=2; Expires=Thu, 01 Jan 1970 00:00:00 GMT', 'c=3; Max-Age=100; Expires=Thu, 01 Jan 1970 00:00:00 GMT']);
  assert.equal(jar.header('stg', A), 'a=1; c=3');
  now += 11_000;
  assert.equal(jar.header('stg', A), 'c=3');
  jar.store('stg', `${A}/`, ['c=; Max-Age=0']);
  assert.equal(jar.header('stg', A), '');
});
test('a newer value replaces the old one with the same name, origin and path', () => {
  const jar = createCookieJar();
  jar.store('stg', `${A}/`, ['sid=old']);
  jar.store('stg', `${A}/`, ['sid=new']);
  assert.equal(jar.header('stg', A), 'sid=new');
  assert.equal(jar.list('stg').length, 1);
});
test('the list shows names and flags but never values', () => {
  const jar = createCookieJar();
  jar.store('stg', `${A}/`, ['sid=VERY-SECRET-VALUE; Secure; HttpOnly; SameSite=Lax']);
  const rows = jar.list('stg');
  assert.equal(rows.length, 1);
  assert.deepEqual(Object.keys(rows[0]).sort(), ['expiresAt', 'httpOnly', 'name', 'origin', 'path', 'sameSite', 'secure']);
  assert.ok(!JSON.stringify(rows).includes('VERY-SECRET-VALUE'));
  assert.equal(rows[0].secure && rows[0].httpOnly, true);
});
test('limits and bad input are ignored', () => {
  const jar = createCookieJar();
  const many = Array.from({ length: 40 }, (_v, i) => `k${i}=v`);
  jar.store('stg', `${A}/`, many);
  assert.equal(jar.list('stg').length, 20);
  assert.equal(parseSetCookie('=novalue', 0, originOf(A)), null);
  assert.equal(parseSetCookie('bad name=1', 0, originOf(A)), null);
  assert.equal(parseSetCookie(`big=${'x'.repeat(5000)}`, 0, originOf(A)), null);
  assert.deepEqual(jar.store('stg', 'ftp://x/', ['a=1']), []);
  assert.deepEqual(jar.store('', A, ['a=1']), []);
});
