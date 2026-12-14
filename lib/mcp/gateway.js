'use strict';
// The agent gateway (step S43, SEC-N02, N12, N14). Every tool call from an assistant passes through `call(secret, tool, args)`:
//   1. the secret must belong to a live session (per-session, random, compared in constant time), and the profile must not have expired
//   2. the per-minute rate limit of the profile applies
//   3. the tool runs against the profile's own view of the catalog (see tools.js)
//   4. the result is redacted and size-capped, so a token, a header with credentials or a huge body never reaches the assistant
//   5. the call, and what the gateway decided, is written to the audit log (inputs redacted)
// Agent input is untrusted data: it is never evaluated, and nothing here sends a request.
const crypto = require('node:crypto');
const { redactForModel } = require('../redaction');
const { createTools } = require('./tools');

const MAX_OUTPUT_CHARS = 12000;
const MAX_SESSIONS = 10;
const MAX_ARG_CHARS = 20000;

const sha = (text) => crypto.createHash('sha256').update(text, 'utf8').digest();

function createGateway({ profiles, audit, approvals, getOperations, getEnvironments, chatCatalog, settings, now = () => Date.now() }) {
  const sessions = new Map();
  const tools = createTools({ approvals, getEnvironments, chatCatalog, settings, now });
  const log = (event) => (audit ? audit.append(event) : { ok: true });

  const cap = (value) => {
    const safe = redactForModel(value);
    let text = JSON.stringify(safe);
    if (text.length <= MAX_OUTPUT_CHARS) return safe;
    return { ok: safe.ok !== false, truncated: true, note: `The answer was longer than ${MAX_OUTPUT_CHARS} characters and was shortened.`, text: `${text.slice(0, MAX_OUTPUT_CHARS - 200)}…` };
  };

  /** The session for this secret, or null. Every session is compared so timing does not say which one matched. */
  function authenticate(secret) {
    if (typeof secret !== 'string' || secret.length < 20 || secret.length > 200) return null;
    const given = sha(secret);
    let found = null;
    for (const session of sessions.values()) if (crypto.timingSafeEqual(session.secretHash, given)) found = session;
    return found;
  }

  return {
    /** Starts a session for a profile. The secret is returned once, for the app to show; only its hash is kept. */
    openSession(profileId) {
      const profile = profiles.get(profileId);
      if (!profile) return { ok: false, problems: ['That profile does not exist.'] };
      if (profile.expiresAt <= now()) return { ok: false, problems: ['That profile has expired. Edit it to give it a new end time.'] };
      for (const [id, s] of sessions) if (s.profileId === profileId) sessions.delete(id);
      if (sessions.size >= MAX_SESSIONS) return { ok: false, problems: [`At most ${MAX_SESSIONS} sessions can be open. Close one first.`] };
      const secret = crypto.randomBytes(32).toString('base64url');
      const session = { id: `sess-${crypto.randomBytes(6).toString('hex')}`, profileId, secretHash: sha(secret), openedAt: now(), calls: [], actions: 0 };
      sessions.set(session.id, session);
      log({ type: 'session', event: 'opened', profileId, sessionId: session.id });
      return { ok: true, sessionId: session.id, secret, profileId };
    },
    closeSession(sessionId) {
      const s = sessions.get(sessionId);
      if (!s) return false;
      sessions.delete(sessionId);
      log({ type: 'session', event: 'closed', profileId: s.profileId, sessionId });
      return true;
    },
    closeAll() { for (const id of [...sessions.keys()]) this.closeSession(id); },
    listSessions() { return [...sessions.values()].map((s) => ({ sessionId: s.id, profileId: s.profileId, openedAt: s.openedAt, actions: s.actions, callsLastMinute: s.calls.filter((t) => t > now() - 60000).length })); },
    authenticate,
    toolDefinitions: () => tools.definitions,

    async call(secret, tool, args) {
      const session = authenticate(secret);
      if (!session) { log({ type: 'denied', reason: 'unknown-secret', tool: String(tool).slice(0, 60) }); return { ok: false, code: 'E_AUTH', reason: 'This client is not signed in. Use the secret shown in Reqzen.' }; }
      const profile = profiles.get(session.profileId);
      const base = { type: 'tool', tool: String(tool).slice(0, 60), profileId: session.profileId, sessionId: session.id };
      if (!profile) { log({ ...base, outcome: 'denied', code: 'E_PROFILE' }); return { ok: false, code: 'E_PROFILE', reason: 'This profile no longer exists.' }; }
      if (profile.expiresAt <= now()) { log({ ...base, outcome: 'denied', code: 'E_EXPIRED' }); return { ok: false, code: 'E_EXPIRED', reason: 'This profile has expired. Create a new one in Reqzen.' }; }
      const t = now();
      session.calls = session.calls.filter((at) => at > t - 60000);
      if (session.calls.length >= profile.ratePerMin) { log({ ...base, outcome: 'denied', code: 'E_RATE' }); return { ok: false, code: 'E_RATE', reason: `Too many calls (${profile.ratePerMin} a minute is the limit for this profile). Wait a moment.` }; }
      session.calls.push(t);
      let size = 0;
      try { size = JSON.stringify(args === undefined ? {} : args).length; } catch { size = Infinity; }
      if (size > MAX_ARG_CHARS) { log({ ...base, outcome: 'denied', code: 'E_INPUT' }); return { ok: false, code: 'E_INPUT', reason: 'The input is too large.' }; }
      let result;
      try { result = await tools.call(tool, { profile, session }, args); } catch (error) { result = { ok: false, code: 'E_TOOL', reason: error instanceof Error ? error.message.slice(0, 200) : 'The tool failed.' }; }
      const logged = log({ ...base, outcome: result.ok === false ? 'refused' : 'ok', code: result.code, args: redactForModel(args === undefined ? {} : args), actionId: result.actionId });
      // A call that changes what the user is asked to approve must be on record; if the log cannot be written, refuse it.
      if (logged && logged.ok === false && tool === 'invoke' && result.actionId) { approvals.reject(result.actionId); return { ok: false, code: 'E_AUDIT', reason: 'The audit log could not be written, so this action was not queued.' }; }
      return cap(result);
    },
  };
}

module.exports = { createGateway, MAX_OUTPUT_CHARS };
