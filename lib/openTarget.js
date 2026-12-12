// Opening a project folder from the operating system (step S54): "Open with Reqzen" on macOS, a command-line argument or
// the jump list on Windows. The folder is only offered to the page, which asks before scanning; nothing is read here.
const path = require('path');

/** The first argument that is an existing folder, as an absolute path. Flags and files are ignored. */
function folderFromArgs(args, { cwd = process.cwd(), fs = require('fs'), exclude = [] } = {}) {
  for (const raw of Array.isArray(args) ? args : []) {
    if (typeof raw !== 'string' || !raw || raw.startsWith('-') || raw.length > 4096) continue;
    const absolute = path.resolve(cwd, raw);
    if (exclude.some((skip) => path.resolve(skip) === absolute)) continue; // the app's own folder, when run from source
    try { if (fs.statSync(absolute).isDirectory()) return absolute; } catch { /* not a folder */ }
  }
  return null;
}

/** Arguments after the program itself. Flags are skipped by folderFromArgs and the app folder is excluded by the caller. */
function userArgs(argv) {
  return Array.isArray(argv) ? argv.slice(1) : [];
}

/** What the page is told: a folder and a short display name. Never the whole path as a name. */
function describeFolder(folder) {
  return { folder, name: path.basename(folder) || folder };
}

module.exports = { folderFromArgs, userArgs, describeFolder };
