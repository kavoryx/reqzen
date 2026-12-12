import test from 'node:test';
import assert from 'node:assert/strict';
import { describeOAuth, draftFromToken, emptyOAuthDraft, insecureOAuthAddress, oauthProblems, readPrompt } from './oauth.ts';
import type { TokenType } from '../types/workspace.ts';

const token = (oauth: Partial<NonNullable<TokenType['oauth']>> = {}): TokenType => ({ id: 't', name: 'Provider', mode: 'oauth', oauth: { flow: 'code', authorizeUrl: 'https://a.example/authorize', tokenUrl: 'https://a.example/token', deviceUrl: '', clientId: 'c', clientAuth: 'body', scopes: ['read'], ...oauth } });

test('the form says what is missing for each flow', () => {
  const draft = { ...emptyOAuthDraft(), name: 'P', clientId: 'c', tokenUrl: 'https://a.example/t' };
  assert.deepEqual(oauthProblems({ ...draft, flow: 'code' }, false), ['Enter the authorise address (http or https).']);
  assert.deepEqual(oauthProblems({ ...draft, flow: 'device' }, false), ['Enter the device address (http or https).']);
  assert.deepEqual(oauthProblems({ ...draft, flow: 'client_credentials' }, false), ['Client credentials need a client secret.']);
  assert.deepEqual(oauthProblems({ ...draft, flow: 'client_credentials' }, true), []);
  assert.deepEqual(oauthProblems({ ...draft, authorizeUrl: 'https://a.example/a' }, false), []);
  assert.ok(oauthProblems({ ...draft, tokenUrl: 'ftp://x', name: '' }, false).length === 3);
});
test('editing starts without the secret, and keeps the other values', () => {
  const draft = draftFromToken({ ...token({ hasClientSecret: true }), environmentIds: ['stg'] });
  assert.equal(draft.clientSecret, '');
  assert.equal(draft.scopes, 'read');
  assert.deepEqual(draft.environmentIds, ['stg']);
});
test('plain http to another computer is flagged only when a secret would be sent', () => {
  assert.equal(insecureOAuthAddress(token({ tokenUrl: 'http://auth.example/token' })), '');
  assert.equal(insecureOAuthAddress(token({ tokenUrl: 'http://auth.example/token', hasClientSecret: true })), 'http://auth.example/token');
  assert.equal(insecureOAuthAddress(token({ flow: 'client_credentials', tokenUrl: 'http://auth.example/token' })), 'http://auth.example/token');
  assert.equal(insecureOAuthAddress(token({ tokenUrl: 'http://127.0.0.1:9/token', hasClientSecret: true })), '');
});
test('a token type is described in a short line', () => {
  assert.equal(describeOAuth(token()), 'OAuth 2 · Browser sign-in · read');
  assert.equal(describeOAuth(token({ flow: 'device', scopes: [] })), 'OAuth 2 · Device code');
});
test('prompts from the main process are read carefully', () => {
  assert.deepEqual(readPrompt({ kind: 'redirect', tokenTypeId: 't', environmentId: 'e', redirectUri: 'http://127.0.0.1:5/callback', authorizeHost: 'a.example' }), { kind: 'redirect', tokenTypeId: 't', environmentId: 'e', redirectUri: 'http://127.0.0.1:5/callback', authorizeHost: 'a.example' });
  assert.equal(readPrompt({ kind: 'device', userCode: 'AB-12', verificationUri: 'https://x/v' })?.kind, 'device');
  assert.equal(readPrompt({ kind: 'done' })?.kind, 'done');
  assert.equal(readPrompt({ kind: 'weird' }), null);
  assert.equal(readPrompt(null), null);
});
