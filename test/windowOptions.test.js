const test = require('node:test');
const assert = require('node:assert/strict');
const { platformWindowOptions } = require('../lib/windowOptions');

test('macOS uses inset native traffic lights', () => {
  assert.deepEqual(platformWindowOptions('darwin', false), {
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 22 },
  });
});

test('Windows uses a theme-matched overlay with its menu hidden (Mica is chosen separately, by lib/materials.js)', () => {
  assert.deepEqual(platformWindowOptions('win32', false), {
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#F6F7F9', symbolColor: '#526071', height: 48 },
    autoHideMenuBar: true,
  });
  assert.equal(platformWindowOptions('win32', true).titleBarOverlay.color, '#171B22');
});

test('other platforms keep Electron native window chrome', () => {
  assert.deepEqual(platformWindowOptions('linux', false), {});
});

test('the macOS traffic lights sit on the centre line of the top bar, with room before the brand', () => {
  const { MAC_TOPBAR_HEIGHT, MAC_LIGHT_SIZE, MAC_TRAFFIC_LIGHT_POSITION } = require('../lib/windowOptions');
  const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'ui', 'src', 'styles', 'layout.css'), 'utf8');
  const barHeight = Number(/\.topbar \{[^}]*height: (\d+)px/.exec(css)[1]);
  const padding = Number(/data-platform="mac"\] \.topbar \{ padding-left: (\d+)px/.exec(css)[1]);
  assert.equal(barHeight, MAC_TOPBAR_HEIGHT);
  assert.equal(MAC_TRAFFIC_LIGHT_POSITION.y + MAC_LIGHT_SIZE / 2, barHeight / 2, 'the lights are centred in the bar');
  const lightsEnd = MAC_TRAFFIC_LIGHT_POSITION.x + 2 * 20 + MAC_LIGHT_SIZE;
  assert.ok(padding - lightsEnd >= 14, `the brand starts ${padding - lightsEnd}px after the lights`);
});
