'use strict';
// macOS notarisation support (step S68). electron-builder does the notarisation itself when `mac.notarize` is on
// (`npm run dist:mac-signed`), reading APPLE_* variables from the environment. This file adds two safety checks around it:
//   preflight(env): the variables a notarised build needs (names only, never values);
//   afterSign(context): after signing, when REQZEN_REQUIRE_NOTARIZE=1, checks that Gatekeeper accepts the app, so a build
//   that was not notarised cannot be published by mistake. Other platforms and other builds are skipped.
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const NEEDS = [['APPLE_ID', 'APPLE_API_KEY'], ['APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_API_KEY_ID'], ['APPLE_TEAM_ID', 'APPLE_API_ISSUER']];

function preflight(env = process.env) {
  return NEEDS.filter((names) => !names.some((n) => typeof env[n] === 'string' && env[n].trim() !== '')).map((names) => names.join(' or '));
}

/** Runs `spctl` without a shell. Returns { ok, output }. `run` is replaceable for tests. */
function assess(appPath, run = spawnSync) {
  const result = run('spctl', ['--assess', '--type', 'execute', '--verbose=2', appPath], { encoding: 'utf8' });
  return { ok: result.status === 0, output: `${result.stdout || ''}${result.stderr || ''}`.trim() };
}

async function afterSign(context, { env = process.env, platform = process.platform, run = spawnSync } = {}) {
  if (env.REQZEN_REQUIRE_NOTARIZE !== '1') return { skipped: 'notarisation is not required for this build' };
  if (!context || context.electronPlatformName !== 'darwin') return { skipped: 'not a macOS build' };
  if (platform !== 'darwin') throw new Error('A notarised macOS build must be made on macOS.');
  const missing = preflight(env);
  if (missing.length > 0) throw new Error(`Notarisation needs these settings: ${missing.join('; ')}.`);
  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const verdict = assess(appPath, run);
  if (!verdict.ok) throw new Error(`macOS Gatekeeper does not accept the app, so it is not notarised: ${verdict.output}`);
  return { notarised: true };
}

module.exports = afterSign;
module.exports.afterSign = afterSign;
module.exports.preflight = preflight;
module.exports.assess = assess;
