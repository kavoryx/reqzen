// The support bundle: versions, platform, settings without secrets, recent log lines and the storage event list.
// It is only built to be previewed and saved by the user; nothing is ever sent from here.
const fs = require('fs');
const path = require('path');
const { redactForModel } = require('../redaction');

function buildBundle({ versions = {}, platform = {}, settings = {}, logger, events = [], flags = [], secrets = () => [], logLines = 500 }) {
  const redact = (v) => redactForModel(v, { secrets: secrets() });
  return {
    createdAt: new Date().toISOString(),
    versions: redact(versions),
    platform: redact(platform),
    settings: redact(settings),
    flags: redact(flags),
    events: redact(events),
    log: logger ? logger.tail(logLines).map((l) => redactForModel(l, { secrets: secrets() })) : [],
  };
}

/** Plain text for the preview dialog: exactly what would be saved. */
function previewText(bundle) { return JSON.stringify(bundle, null, 2); }

/** Writes the bundle as a folder the user can inspect and attach. Called only after the user chooses to save. */
function saveBundle(bundle, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const parts = { 'info.json': { createdAt: bundle.createdAt, versions: bundle.versions, platform: bundle.platform, flags: bundle.flags }, 'settings.json': bundle.settings, 'events.json': bundle.events };
  for (const [name, value] of Object.entries(parts)) fs.writeFileSync(path.join(dir, name), JSON.stringify(value, null, 2));
  fs.writeFileSync(path.join(dir, 'log.txt'), bundle.log.join('\n') + '\n');
  return dir;
}

module.exports = { buildBundle, previewText, saveBundle };
