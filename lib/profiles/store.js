// Profiles (step S74). A profile is a separate data folder: environments, secrets, history, cookies, AI settings, logs,
// caches and the browser storage all live under it, so nothing can leak from one profile to another by construction.
// The first profile ("Personal", id "default") keeps using the data folder earlier versions used, so nothing is moved.
// Other profiles live under <data folder>/profiles/<id>. The list of profiles is kept outside every profile.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { atomicWriteFileSync } = require('../storage/atomicWrite');

const FILE = 'profiles.json';
const DEFAULT_ID = 'default';
const MAX_PROFILES = 8;
const NAME_MAX = 40;

class ProfileError extends Error {
  constructor(code, message) { super(message); this.name = 'ProfileError'; this.code = code; }
}

const defaultRegistry = () => ({ version: 1, active: DEFAULT_ID, profiles: [{ id: DEFAULT_ID, name: 'Personal', sensitive: false, created: 0 }] });
const validId = (id) => id === DEFAULT_ID || (typeof id === 'string' && /^p-[0-9a-f]{8}$/.test(id));

/** The folder that holds one profile's data. */
function rootFor(base, id) {
  if (!validId(id)) throw new ProfileError('E_PROFILE_NAME', 'That is not a profile.');
  return id === DEFAULT_ID ? base : path.join(base, 'profiles', id);
}

function cleanName(value) {
  const name = String(value === undefined || value === null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!name) throw new ProfileError('E_PROFILE_NAME', 'Give the profile a name.');
  if (name.length > NAME_MAX) throw new ProfileError('E_PROFILE_NAME', `A profile name can have at most ${NAME_MAX} characters.`);
  return name;
}

/** Reads the list; anything damaged or missing falls back to the single default profile. Never throws. */
function load(base) {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(path.join(base, FILE), 'utf8')); } catch { return defaultRegistry(); }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.profiles)) return defaultRegistry();
  const seen = new Set();
  const profiles = [];
  for (const p of raw.profiles) {
    if (!p || typeof p !== 'object' || !validId(p.id) || seen.has(p.id)) continue;
    let name;
    try { name = cleanName(p.name); } catch { name = p.id === DEFAULT_ID ? 'Personal' : 'Profile'; }
    seen.add(p.id);
    profiles.push({ id: p.id, name, sensitive: p.sensitive === true, created: Number.isFinite(p.created) ? p.created : 0 });
  }
  if (!seen.has(DEFAULT_ID)) profiles.unshift(defaultRegistry().profiles[0]);
  const active = seen.has(raw.active) || raw.active === DEFAULT_ID ? raw.active : DEFAULT_ID;
  return { version: 1, active, profiles: profiles.slice(0, MAX_PROFILES) };
}

function save(base, registry) {
  atomicWriteFileSync(path.join(base, FILE), `${JSON.stringify(registry, null, 2)}\n`);
  return registry;
}

const find = (registry, id) => registry.profiles.find((p) => p.id === id);
const sameName = (registry, name, exceptId) => registry.profiles.some((p) => p.id !== exceptId && p.name.toLowerCase() === name.toLowerCase());

function create(base, input, now = Date.now) {
  const registry = load(base);
  const name = cleanName(input && input.name);
  if (registry.profiles.length >= MAX_PROFILES) throw new ProfileError('E_PROFILE_LIMIT', `At most ${MAX_PROFILES} profiles can be kept. Remove one first.`);
  if (sameName(registry, name)) throw new ProfileError('E_PROFILE_NAME', 'A profile with that name already exists.');
  let id;
  do { id = `p-${crypto.randomBytes(4).toString('hex')}`; } while (find(registry, id));
  const profile = { id, name, sensitive: !!(input && input.sensitive === true), created: now() };
  registry.profiles.push(profile);
  fs.mkdirSync(rootFor(base, id), { recursive: true, mode: 0o700 });
  save(base, registry);
  return profile;
}

function rename(base, id, nameInput) {
  const registry = load(base);
  const profile = find(registry, id);
  if (!profile) throw new ProfileError('E_PROFILE_NAME', 'That profile no longer exists.');
  const name = cleanName(nameInput);
  if (sameName(registry, name, id)) throw new ProfileError('E_PROFILE_NAME', 'A profile with that name already exists.');
  profile.name = name;
  save(base, registry);
  return profile;
}

function setSensitive(base, id, value) {
  const registry = load(base);
  const profile = find(registry, id);
  if (!profile) throw new ProfileError('E_PROFILE_NAME', 'That profile no longer exists.');
  profile.sensitive = value === true;
  save(base, registry);
  return profile;
}

function setActive(base, id) {
  const registry = load(base);
  if (!find(registry, id)) throw new ProfileError('E_PROFILE_NAME', 'That profile no longer exists.');
  registry.active = id;
  save(base, registry);
  return registry;
}

/** Removes a profile and its data folder. The first profile and the one in use cannot be removed. */
function remove(base, id) {
  const registry = load(base);
  const profile = find(registry, id);
  if (!profile) throw new ProfileError('E_PROFILE_NAME', 'That profile no longer exists.');
  if (id === DEFAULT_ID) throw new ProfileError('E_PROFILE_ACTIVE', 'The first profile cannot be removed.');
  if (id === registry.active) throw new ProfileError('E_PROFILE_ACTIVE', 'Switch to another profile before removing this one.');
  const root = rootFor(base, id);
  // Only ever delete inside <data folder>/profiles/, whatever the id says.
  const profilesDir = path.join(base, 'profiles');
  if (path.dirname(root) !== profilesDir) throw new ProfileError('E_PROFILE_NAME', 'That is not a profile.');
  registry.profiles = registry.profiles.filter((p) => p.id !== id);
  save(base, registry);
  fs.rmSync(root, { recursive: true, force: true });
  return registry;
}

module.exports = { FILE, DEFAULT_ID, MAX_PROFILES, NAME_MAX, ProfileError, rootFor, load, save, create, rename, remove, setSensitive, setActive, cleanName };
