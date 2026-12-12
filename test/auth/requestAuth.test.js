const test = require('node:test');
const assert = require('node:assert/strict');
const { basicHeader } = require('../../lib/auth/basic');
const { parseChallenge, digestHeader } = require('../../lib/auth/digest');
const { applyApiKey, checkApiKey } = require('../../lib/auth/apiKey');
const { signV4, awsV4Signer, canonicalQuery } = require('../../lib/auth/signing');
const auth = require('../../lib/auth');

const EXAMPLE = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', region: 'us-east-1', service: 'service' };

test('Basic: the RFC 7617 example, and names and values that are refused', () => {
  assert.equal(basicHeader('Aladdin', 'open sesame'), 'Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==');
  assert.equal(basicHeader('user', ''), `Basic ${Buffer.from('user:').toString('base64')}`);
  assert.equal(basicHeader('Zoë', 'pässword'), `Basic ${Buffer.from('Zoë:pässword', 'utf8').toString('base64')}`);
  assert.throws(() => basicHeader('a:b', 'x'), /colon/);
  assert.throws(() => basicHeader('', 'x'), /user name/);
  assert.throws(() => basicHeader('a', 'x\ny'), /line break/);
});

test('Digest: the RFC 2617 example gives the published response', () => {
  const challenge = parseChallenge('Digest realm="testrealm@host.com", qop="auth,auth-int", nonce="dcd98b7102dd2f0e8b11d0f600bfb0c093", opaque="5ccc069c403ebaf9f0171e9517f40e41"');
  assert.equal(challenge.qop, 'auth');
  const header = digestHeader({ challenge, username: 'Mufasa', password: 'Circle Of Life', method: 'GET', url: 'http://www.nowhere.org/dir/index.html', cnonce: '0a4f113b' });
  assert.match(header, /response="6629fae49393a05397450978507c4ef1"/);
  assert.match(header, /uri="\/dir\/index\.html"/);
  assert.match(header, /opaque="5ccc069c403ebaf9f0171e9517f40e41"/);
  assert.match(header, /^Digest username="Mufasa", realm="testrealm@host\.com"/);
});

test('Digest: the RFC 7616 SHA-256 example gives the published response', () => {
  const challenge = parseChallenge('Digest realm="http-auth@example.org", qop="auth, auth-int", algorithm=SHA-256, nonce="7ypf/xlj9XXwfDPEoM4URrv/xwf94BcCAzFZH4GiTo0v", opaque="FQhe/qaU925kfnzjCev0ciny7QMkPqMAFRtzCUYo5tdS"');
  const header = digestHeader({ challenge, username: 'Mufasa', password: 'Circle of Life', method: 'GET', url: 'http://www.example.org/dir/index.html', cnonce: 'f2/wE4q74E6zIJEtWaHKaf5wv/H5QzzpXusqGemxURZJ' });
  assert.match(header, /response="753927fa0e85d155564e2e272a28d1802ca10daf4496794697cf8db5856cb6c1"/);
  assert.match(header, /algorithm=SHA-256/);
});

test('Digest: challenges are read carefully, and ones that cannot be answered are explained', () => {
  assert.equal(parseChallenge('Basic realm="x"'), null);
  assert.equal(parseChallenge(''), null);
  assert.equal(parseChallenge('Digest realm="x"'), null);
  const mixed = parseChallenge('Basic realm="b", Digest realm="a, b", nonce="n1", algorithm=MD5');
  assert.equal(mixed.realm, 'a, b');
  assert.equal(mixed.qop, '');
  const sess = parseChallenge('Digest realm="x", nonce="n", algorithm=MD5-sess, qop="auth"');
  assert.throws(() => digestHeader({ challenge: sess, username: 'u', password: 'p', method: 'GET', url: 'http://h/' }), /not supported/);
  const intOnly = parseChallenge('Digest realm="x", nonce="n", qop="auth-int"');
  assert.throws(() => digestHeader({ challenge: intOnly, username: 'u', password: 'p', method: 'GET', url: 'http://h/' }), /quality of protection/);
  const old = digestHeader({ challenge: parseChallenge('Digest realm="x", nonce="n"'), username: 'u', password: 'p', method: 'GET', url: 'http://h/a?b=1' });
  assert.doesNotMatch(old, /qop=|cnonce=/);
  assert.match(old, /uri="\/a\?b=1"/);
});

test('API key: header, query and cookie placements, with replacement and merging', () => {
  const base = { url: 'https://h.example/items?a=1&key=old', headers: { Cookie: 'sid=1' } };
  assert.deepEqual(applyApiKey(base, { placement: 'header', name: 'X-API-Key', value: 'k1' }), { headers: { 'X-API-Key': 'k1' }, url: base.url });
  assert.equal(applyApiKey(base, { placement: 'query', name: 'key', value: 'new value&x' }).url, 'https://h.example/items?a=1&key=new+value%26x');
  assert.equal(applyApiKey(base, { placement: 'query', name: 'api_key', value: 'k' }).url, 'https://h.example/items?a=1&key=old&api_key=k');
  assert.deepEqual(applyApiKey(base, { placement: 'cookie', name: 'apikey', value: 'k1' }).headers, { Cookie: 'sid=1; apikey=k1' });
  assert.deepEqual(applyApiKey({ url: base.url, headers: {} }, { placement: 'cookie', name: 'apikey', value: 'k1' }).headers, { Cookie: 'apikey=k1' });
});

test('API key: the placement and name matrix is checked', () => {
  const bad = (input) => checkApiKey(input).problems.join(' ');
  assert.match(bad({ placement: 'header', name: 'Bad Name', value: 'k' }), /letters, digits/);
  assert.match(bad({ placement: 'header', name: 'Host', value: 'k' }), /cannot be set/);
  assert.match(bad({ placement: 'header', name: 'Cookie', value: 'k' }), /cannot be set/);
  assert.match(bad({ placement: 'cookie', name: 'a', value: 'x y' }), /cannot contain spaces/);
  assert.match(bad({ placement: 'query', name: '', value: 'k' }), /name of the key/);
  assert.match(bad({ placement: 'header', name: 'X-Key', value: '' }), /Enter the key/);
  assert.match(bad({ placement: 'header', name: 'X-Key', value: 'a\nb' }), /not allowed/);
  assert.equal(bad({ placement: 'query', name: 'api key', value: 'a b' }), '');
  assert.equal(bad({ placement: 'nonsense', name: 'X-Key', value: 'k' }), '');
});

test('SigV4: the AWS get-vanilla example matches step by step', () => {
  const r = signV4({ method: 'GET', url: 'https://example.amazonaws.com/', headers: {}, now: new Date('2015-08-30T12:36:00Z') }, EXAMPLE);
  assert.equal(r.canonicalRequest, ['GET', '/', '', 'host:example.amazonaws.com', 'x-amz-date:20150830T123600Z', '', 'host;x-amz-date', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'].join('\n'));
  assert.equal(r.stringToSign, 'AWS4-HMAC-SHA256\n20150830T123600Z\n20150830/us-east-1/service/aws4_request\nbb579772317eb040ac9ed261061d46c1f17a8133879d6129b6e1c25292927e63');
  assert.equal(r.signature, '5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31');
  assert.equal(r.headers.Authorization, 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31');
  assert.equal(r.headers['X-Amz-Date'], '20150830T123600Z');
});

test('SigV4: the AWS documentation ListUsers example (query string and a signed content-type)', () => {
  const r = signV4({ method: 'GET', url: 'https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' }, now: new Date('2015-08-30T12:36:00Z') },
    { ...EXAMPLE, service: 'iam' });
  assert.equal(r.signature, '5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7');
  assert.match(r.headers.Authorization, /SignedHeaders=content-type;host;x-amz-date/);
});

test('SigV4: query order and encoding, body hash, session token, S3 content hash and path rules', () => {
  assert.equal(canonicalQuery('?b=2&a=2&a=1&c=%20x&d=a+b'), 'a=1&a=2&b=2&c=%20x&d=a%20b');
  const body = signV4({ method: 'POST', url: 'https://h.example/', headers: {}, body: '{"a":1}', now: new Date('2015-08-30T12:36:00Z') }, EXAMPLE);
  assert.ok(body.canonicalRequest.endsWith(require('node:crypto').createHash('sha256').update('{"a":1}').digest('hex')));
  const token = signV4({ method: 'GET', url: 'https://h.example/', headers: {}, now: new Date('2015-08-30T12:36:00Z') }, { ...EXAMPLE, sessionToken: 'FAKE-SESSION-TOKEN' });
  assert.equal(token.headers['X-Amz-Security-Token'], 'FAKE-SESSION-TOKEN');
  assert.match(token.headers.Authorization, /SignedHeaders=host;x-amz-date;x-amz-security-token/);
  const s3 = signV4({ method: 'GET', url: 'https://b.example/my%20key/a!b', headers: {}, now: new Date('2015-08-30T12:36:00Z') }, { ...EXAMPLE, service: 's3' });
  assert.ok(s3.headers['X-Amz-Content-Sha256']);
  assert.equal(s3.canonicalRequest.split('\n')[1], '/my%20key/a%21b');
  const other = signV4({ method: 'GET', url: 'https://h.example/my%20key', headers: {}, now: new Date('2015-08-30T12:36:00Z') }, EXAMPLE);
  assert.equal(other.canonicalRequest.split('\n')[1], '/my%2520key');
  // A header the caller already had (and any old signature) is replaced, never signed twice.
  const again = signV4({ method: 'GET', url: 'https://h.example/', headers: { Authorization: 'old', 'X-Amz-Date': 'old' }, now: new Date('2015-08-30T12:36:00Z') }, EXAMPLE);
  const clean = signV4({ method: 'GET', url: 'https://h.example/', headers: {}, now: new Date('2015-08-30T12:36:00Z') }, EXAMPLE);
  assert.equal(again.signature, clean.signature);
  assert.ok(!again.canonicalRequest.includes('old'));
});

test('SigV4: a signer returns headers only and needs complete credentials', () => {
  const signer = awsV4Signer(EXAMPLE);
  const out = signer.sign({ method: 'GET', url: 'https://example.amazonaws.com/', headers: {}, now: new Date('2015-08-30T12:36:00Z') });
  assert.deepEqual(Object.keys(out), ['headers']);
  assert.equal(signer.name, 'aws-sigv4');
  assert.throws(() => signV4({ method: 'GET', url: 'https://h/', headers: {} }, { ...EXAMPLE, secretAccessKey: '' }), /secret access key/);
  assert.throws(() => signV4({ method: 'GET', url: 'https://h/', headers: {} }, { ...EXAMPLE, region: '' }), /region/);
});

test('apply and checkAuth: every type adds what it should, and incomplete settings are explained', () => {
  const request = { method: 'GET', url: 'https://h.example/a', headers: { Accept: 'x' } };
  assert.equal(auth.apply({ type: 'basic', username: 'u', password: 'p' }, request).headers.Authorization, `Basic ${Buffer.from('u:p').toString('base64')}`);
  assert.equal(auth.apply({ type: 'apikey', placement: 'header', name: 'x-api-key', value: 'k' }, { ...request, headers: { 'X-Api-Key': 'old' } }).headers['x-api-key'], 'k');
  assert.match(auth.apply({ type: 'sigv4', ...EXAMPLE }, request).headers.Authorization, /^AWS4-HMAC-SHA256 /);
  assert.throws(() => auth.apply({ type: 'digest', username: 'u' }, request), /challenge/);
  assert.deepEqual(auth.checkAuth({ type: 'basic', username: 'u' }), []);
  assert.ok(auth.checkAuth({ type: 'basic', username: 'a:b' }).length);
  assert.ok(auth.checkAuth({ type: 'sigv4', accessKeyId: 'a' }).length >= 3);
  assert.deepEqual(auth.checkAuth({ type: 'nope' }), ['Choose an authentication type.']);
  assert.deepEqual(auth.secretsOf({ type: 'basic', username: 'user', password: 'pass-word' }).includes('pass-word'), true);
  assert.deepEqual(auth.secretsOf({ type: 'sigv4', secretAccessKey: 'abcd1234', sessionToken: 'tok-12345' }), ['abcd1234', 'tok-12345']);
});
