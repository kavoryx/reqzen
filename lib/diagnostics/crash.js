// Crash reports are opt-in and off by default. This module only writes a redacted report to a local folder so the
// user can attach it themselves; it contains no network code, so nothing can be sent from here, enabled or not.
const fs = require('fs');
const path = require('path');
const { redactForModel } = require('../redaction');

function createCrashRecorder({ dir, enabled = () => false, now = () => new Date() }) {
  return {
    /** Records an error when the user has opted in. Returns the report path, or null when disabled. */
    record(error, context) {
      if (!enabled()) return null;
      const report = redactForModel({ time: now().toISOString(), name: error && error.name, code: error && error.code, message: error && error.message, stack: error && error.stack, context });
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `crash-${now().toISOString().replace(/[:.]/g, '-')}.json`);
      fs.writeFileSync(file, JSON.stringify(report, null, 2));
      return file;
    },
  };
}

module.exports = { createCrashRecorder };
