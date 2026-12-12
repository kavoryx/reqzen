'use strict';
// Agent profiles for the MCP gateway (step S43, doc 09, SEC-N02). A profile says what one connected assistant may do:
//   { id, name, scopes: { [serviceId | '*']: 'read' | 'write' }, environments: null | [environmentId], maxSteps, ratePerMin, expiresAt }
// Defaults are the safe ones: read-only on every service, non-production environments only, a short life.
//   environments null  = every enabled non-production environment      environments [ids] = exactly those (production only if listed)
//   maxSteps           = how many actions (invoke calls) one session may queue     ratePerMin = tool calls per minute
// Profiles hold no secrets. They are stored through the storage layer (with backups). A session secret is made at run time and never stored.
const crypto = require('node:crypto');
const storage = require('../storage');

const DEFAULT_LIFETIME_MS = 8 * 60 * 60 * 1000;
const MAX_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_PROFILES = 25;
const LIMITS = Object.freeze({ maxSteps: [1, 50, 5], ratePerMin: [1, 600, 60] });
const SCOPES = new Set(['read', 'write']);

const clampInt = (value, [min, max, fallback]) => (Number.isInteger(value) ? Math.min(max, Math.max(min, value)) : fallback);
const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/** A clean profile from untrusted input. Unknown fields are dropped; bad values fall back to the safe default. */
function normalize(raw, { now = Date.now() } = {}) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const scopes = {};
  const given = input.scopes && typeof input.scopes === 'object' && !Array.isArray(input.scopes) ? input.scopes : { '*': 'read' };
  for (const [service, scope] of Object.entries(given).slice(0, 200)) {
    if (SCOPES.has(scope) && typeof service === 'string' && service.length > 0 && service.length <= 200) scopes[service] = scope;
  }
  if (Object.keys(scopes).length === 0) scopes['*'] = 'read';
  const environments = Array.isArray(input.environments) ? [...new Set(input.environments.filter((e) => typeof e === 'string' && e).map((e) => e.slice(0, 200)))].slice(0, 100) : null;
  const expiresAt = Number.isFinite(input.expiresAt) ? Math.min(Math.max(input.expiresAt, 0), now + MAX_LIFETIME_MS) : now + DEFAULT_LIFETIME_MS;
  return {
    id: typeof input.id === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(input.id) ? input.id : `agent-${crypto.randomBytes(6).toString('hex')}`,
    name: text(input.name, 80) || 'Assistant',
    scopes,
    environments,
    maxSteps: clampInt(input.maxSteps, LIMITS.maxSteps),
    ratePerMin: clampInt(input.ratePerMin, LIMITS.ratePerMin),
    expiresAt,
  };
}

const scopeFor = (profile, serviceId) => profile.scopes[serviceId] || profile.scopes['*'] || null;

/** Whether this profile may use this environment at all (reads included). */
function environmentAllowed(profile, environment) {
  if (!environment || environment.enabled === false) return { ok: false, reason: 'That environment is not available.' };
  if (profile.environments === null) {
    return environment.production === true ? { ok: false, reason: 'This profile may not use production environments.' } : { ok: true };
  }
  return profile.environments.includes(environment.environmentId) ? { ok: true } : { ok: false, reason: 'This profile may not use that environment.' };
}

/** Access check for one operation in one environment. `write` is whether the method changes data. */
function checkAccess(profile, { serviceId, write }, environment, now = Date.now()) {
  if (profile.expiresAt <= now) return { ok: false, code: 'E_EXPIRED', reason: 'This profile has expired. Create a new one in Reqzen.' };
  const scope = scopeFor(profile, serviceId);
  if (!scope) return { ok: false, code: 'E_SCOPE', reason: 'This profile has no access to that service.' };
  if (write && scope !== 'write') return { ok: false, code: 'E_SCOPE', reason: 'This profile is read-only for that service.' };
  const env = environmentAllowed(profile, environment);
  if (!env.ok) return { ok: false, code: 'E_ENVIRONMENT', reason: env.reason };
  return { ok: true };
}

function createProfileStore({ file, now = () => Date.now() }) {
  const path = () => (typeof file === 'function' ? file() : file);
  const read = () => {
    const target = path();
    if (!target) return [];
    try {
      const data = storage.readJson(target);
      return Array.isArray(data && data.profiles) ? data.profiles.slice(0, MAX_PROFILES).map((p) => normalize(p, { now: now() })) : [];
    } catch { return []; }
  };
  const write = (profiles) => { const target = path(); if (target) storage.writeJson(target, { v: 1, profiles }, { pretty: true }); };
  return {
    list: read,
    get: (id) => read().find((p) => p.id === id) || null,
    save(raw) {
      const profiles = read();
      const profile = normalize(raw, { now: now() });
      const at = profiles.findIndex((p) => p.id === profile.id);
      if (at >= 0) profiles[at] = profile;
      else if (profiles.length >= MAX_PROFILES) return { ok: false, problems: [`At most ${MAX_PROFILES} profiles can be kept. Remove one first.`] };
      else profiles.push(profile);
      write(profiles);
      return { ok: true, profile };
    },
    remove(id) { const profiles = read(); const next = profiles.filter((p) => p.id !== id); write(next); return next.length !== profiles.length; },
  };
}

module.exports = { normalize, scopeFor, environmentAllowed, checkAccess, createProfileStore, DEFAULT_LIFETIME_MS, MAX_PROFILES, LIMITS };
