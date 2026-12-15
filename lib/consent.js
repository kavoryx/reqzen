'use strict';
// Versioned consent (step S68, docs/15 section 4). The wording lives in lib/consent/*.json, never in code, and carries a
// version. A recorded acceptance is only valid for the version it was given for: when the text changes, the user is asked again.
const fs = require('node:fs');
const path = require('node:path');
const storage = require('./storage');

const KINDS = Object.freeze({ 'hosted-ai': require('./consent/hosted-ai.json') });
const SUBJECT = /^[a-z0-9][a-z0-9-]{0,39}$/;

function createConsentStore(file, texts = KINDS) {
  const read = () => {
    try { const data = storage.readJson(file); return data && typeof data === 'object' && data.accepted && typeof data.accepted === 'object' ? data.accepted : {}; } catch { return {}; }
  };
  const textFor = (kind) => (Object.prototype.hasOwnProperty.call(texts, kind) ? texts[kind] : null);
  return {
    kinds: () => Object.keys(texts),
    /** What the dialog shows, and whether this subject (for example a provider) still needs an answer. */
    status(kind, subject) {
      const text = textFor(kind);
      if (!text || !SUBJECT.test(String(subject))) return { ok: false, problem: 'Unknown consent request.' };
      const given = read()[`${kind}:${subject}`] || null;
      const needed = !given || given.version !== text.version;
      const name = text.providers && text.providers[subject] ? text.providers[subject].name : subject;
      return { ok: true, needed, version: text.version, title: text.title, body: text.body, legalDraft: text.legalDraft || '', subjectName: name, accepted: given && !needed ? { version: given.version, acceptedAt: given.acceptedAt } : null };
    },
    /** Records an answer for the version the user saw. A different version is refused, so the user never accepts text they did not read. */
    accept(kind, subject, version, now = new Date()) {
      const text = textFor(kind);
      if (!text || !SUBJECT.test(String(subject))) return { ok: false, problem: 'Unknown consent request.' };
      if (version !== text.version) return { ok: false, problem: 'The wording changed. Read it again before you agree.', code: 'E_CONSENT_VERSION' };
      const all = read();
      all[`${kind}:${subject}`] = { version: text.version, acceptedAt: now.toISOString() };
      fs.mkdirSync(path.dirname(file), { recursive: true });
      storage.writeJson(file, { version: 1, accepted: all });
      return { ok: true };
    },
    revoke(kind, subject) {
      const all = read();
      delete all[`${kind}:${subject}`];
      fs.mkdirSync(path.dirname(file), { recursive: true });
      storage.writeJson(file, { version: 1, accepted: all });
      return { ok: true };
    },
  };
}

module.exports = { createConsentStore, KINDS };
