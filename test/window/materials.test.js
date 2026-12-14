const test = require('node:test');
const assert = require('node:assert/strict');
const { decideMaterial, readSystemSwitches, materialWindowOptions, applyMaterial, windowsBuild } = require('../../lib/materials');

test('macOS gets vibrancy; Windows 11 gets Mica; Windows 10 and Linux stay solid', () => {
  assert.equal(decideMaterial({ platform: 'darwin' }).kind, 'vibrancy');
  assert.equal(decideMaterial({ platform: 'win32', osRelease: '10.0.22631' }).kind, 'mica');
  assert.equal(decideMaterial({ platform: 'win32', osRelease: '10.0.22000' }).kind, 'mica');
  assert.equal(decideMaterial({ platform: 'win32', osRelease: '10.0.19045' }).kind, 'none');
  assert.equal(decideMaterial({ platform: 'win32', osRelease: '' }).kind, 'none');
  assert.equal(decideMaterial({ platform: 'linux' }).kind, 'none');
});

test('reduced transparency, a high-contrast theme or an unsupported system always give the solid look, with a reason', () => {
  for (const platform of ['darwin', 'win32']) {
    for (const extra of [{ reduceTransparency: true }, { highContrast: true }, { supported: false }]) {
      const result = decideMaterial({ platform, osRelease: '10.0.22631', ...extra });
      assert.equal(result.kind, 'none');
      assert.ok(result.reason.length > 5);
    }
  }
});

test('the Windows build number is read from os.release()', () => {
  assert.equal(windowsBuild('10.0.22631'), 22631);
  assert.equal(windowsBuild('garbage'), 0);
  assert.equal(windowsBuild(undefined), 0);
});

test('system switches are read safely when Electron lacks them', () => {
  assert.deepEqual(readSystemSwitches({}), { reduceTransparency: false, highContrast: false });
  assert.deepEqual(readSystemSwitches({ prefersReducedTransparency: true, shouldUseHighContrastColors: true }), { reduceTransparency: true, highContrast: true });
  assert.deepEqual(readSystemSwitches(null), { reduceTransparency: false, highContrast: false });
  const throwing = { get prefersReducedTransparency() { throw new Error('no'); } };
  assert.equal(readSystemSwitches(throwing).reduceTransparency, false);
});

test('window options make the window see-through only when a material is in use', () => {
  assert.equal(materialWindowOptions('vibrancy', 'darwin', '#F6F7F9').vibrancy, 'sidebar');
  assert.equal(materialWindowOptions('vibrancy', 'darwin', '#F6F7F9').backgroundColor, '#00000000');
  assert.equal(materialWindowOptions('mica', 'win32', '#F6F7F9').backgroundMaterial, 'mica');
  assert.deepEqual(materialWindowOptions('none', 'darwin', '#F6F7F9'), { backgroundColor: '#F6F7F9' });
  assert.deepEqual(materialWindowOptions('mica', 'darwin', '#F6F7F9'), { backgroundColor: '#F6F7F9' });
});

test('applying a material to a live window goes back to solid, and never throws on a window without the methods', () => {
  const calls = [];
  const win = { setVibrancy: (v) => calls.push(['vibrancy', v]), setBackgroundColor: (c) => calls.push(['bg', c]) };
  applyMaterial(win, 'vibrancy', 'darwin', '#F6F7F9');
  applyMaterial(win, 'none', 'darwin', '#F6F7F9');
  assert.deepEqual(calls, [['vibrancy', 'sidebar'], ['bg', '#00000000'], ['vibrancy', null], ['bg', '#F6F7F9']]);
  assert.doesNotThrow(() => applyMaterial({}, 'mica', 'win32', '#fff'));
  assert.doesNotThrow(() => applyMaterial({ setBackgroundColor() { throw new Error('x'); } }, 'none', 'win32', '#fff'));
});

test('development builds can force a material for screenshot tests; a packaged app ignores it', () => {
  const { currentMaterial } = require('../../lib/materials');
  assert.equal(currentMaterial({ nativeTheme: {}, packaged: false, env: { REQZEN_MATERIAL: 'none' }, platform: 'darwin' }).kind, 'none');
  assert.equal(currentMaterial({ nativeTheme: {}, packaged: false, env: { REQZEN_MATERIAL: 'mica' }, platform: 'darwin' }).kind, 'mica');
  assert.equal(currentMaterial({ nativeTheme: {}, packaged: true, env: { REQZEN_MATERIAL: 'none' }, platform: 'darwin' }).kind, 'vibrancy');
  assert.equal(currentMaterial({ nativeTheme: {}, packaged: false, env: { REQZEN_MATERIAL: 'bogus' }, platform: 'darwin' }).kind, 'vibrancy');
});
