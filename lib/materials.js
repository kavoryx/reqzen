// Window materials (step S53): vibrancy on macOS and Mica on Windows 11, with a solid fallback.
// The decision is a pure function so every case can be tested without a window or an operating system.

/** First number of the Windows build from os.release(), e.g. "10.0.22631" -> 22631. 0 when unknown. */
function windowsBuild(osRelease) {
  const parts = String(osRelease || '').split('.');
  const build = Number(parts[2]);
  return Number.isFinite(build) ? build : 0;
}

const MICA_MIN_BUILD = 22000; // Windows 11

/**
 * What the window should be made of.
 * @returns {{kind: 'vibrancy'|'mica'|'none', reason: string}}
 */
function decideMaterial({ platform, osRelease, reduceTransparency = false, highContrast = false, supported = true } = {}) {
  if (reduceTransparency) return { kind: 'none', reason: 'Reduce transparency is on.' };
  if (highContrast) return { kind: 'none', reason: 'A high-contrast theme is on.' };
  if (!supported) return { kind: 'none', reason: 'This system does not offer window materials.' };
  if (platform === 'darwin') return { kind: 'vibrancy', reason: 'macOS vibrancy.' };
  if (platform === 'win32') {
    return windowsBuild(osRelease) >= MICA_MIN_BUILD
      ? { kind: 'mica', reason: 'Windows 11 Mica.' }
      : { kind: 'none', reason: 'Mica needs Windows 11.' };
  }
  return { kind: 'none', reason: 'This platform has no window material.' };
}

/**
 * The decision for this machine right now. In development builds REQZEN_MATERIAL=none|vibrancy|mica forces a result so
 * screenshot tests do not depend on the desktop behind the window; a packaged app ignores it.
 */
function currentMaterial({ nativeTheme, packaged, env = process.env, platform = process.platform, osRelease } = {}) {
  const forced = !packaged && ['none', 'vibrancy', 'mica'].includes(env.REQZEN_MATERIAL) ? env.REQZEN_MATERIAL : null;
  if (forced) return { kind: forced, reason: 'Forced for development (REQZEN_MATERIAL).' };
  return decideMaterial({ platform, osRelease, ...readSystemSwitches(nativeTheme) });
}

/** Reads the system accessibility switches that matter here, tolerating Electron versions that lack them. */
function readSystemSwitches(nativeTheme) {
  const flag = (name) => { try { return !!nativeTheme && nativeTheme[name] === true; } catch { return false; } };
  return { reduceTransparency: flag('prefersReducedTransparency'), highContrast: flag('shouldUseHighContrastColors') };
}

/** BrowserWindow options for a material. A transparent background lets the material show through where the page is see-through. */
function materialWindowOptions(kind, platform, solidColor) {
  if (kind === 'vibrancy' && platform === 'darwin') return { vibrancy: 'sidebar', visualEffectState: 'followWindow', backgroundColor: '#00000000' };
  if (kind === 'mica' && platform === 'win32') return { backgroundMaterial: 'mica', backgroundColor: '#00000000' };
  return { backgroundColor: solidColor };
}

/** Applies a material to a window that already exists. Every call is guarded: an old Electron simply keeps the solid look. */
function applyMaterial(win, kind, platform, solidColor) {
  try {
    if (platform === 'darwin' && typeof win.setVibrancy === 'function') win.setVibrancy(kind === 'vibrancy' ? 'sidebar' : null);
    if (platform === 'win32' && typeof win.setBackgroundMaterial === 'function') win.setBackgroundMaterial(kind === 'mica' ? 'mica' : 'none');
    win.setBackgroundColor(kind === 'none' ? solidColor : '#00000000');
  } catch { /* the page falls back to its solid look */ }
}

module.exports = { currentMaterial, decideMaterial, readSystemSwitches, materialWindowOptions, applyMaterial, windowsBuild, MICA_MIN_BUILD };
