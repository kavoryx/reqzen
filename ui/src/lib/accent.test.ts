import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveAccent, parseSystemAccent } from './accent.ts';
import { contrastRatio, parseHex } from './contrast.ts';

const surfaces = { light: parseHex('#ffffff')!, dark: parseHex('#171b22')! };
const samples = ['#007aff', '#ffcc00', '#34c759', '#ff9500', '#ffffff', '#000000', '#808080', '#ff2d55', '#af52de', '#00ffff', '#7a7a00', '#123456'];

test('the system colour is read from RRGGBB, RRGGBBAA and #RRGGBB, and nothing else', () => {
  assert.deepEqual(parseSystemAccent('0A84FFFF'), { r: 10, g: 132, b: 255 });
  assert.deepEqual(parseSystemAccent('#0a84ff'), { r: 10, g: 132, b: 255 });
  for (const bad of ['', 'blue', '12345', '0A84FFFFFF', null, undefined, 7, 'GGGGGG']) assert.equal(parseSystemAccent(bad), null);
});

for (const [name, dark] of [['light', false], ['dark', true]] as const) {
  test(`${name}: for any system colour the accent reads on the surface and the filled-accent label reads on the accent`, () => {
    for (const sample of samples) {
      const out = deriveAccent(parseHex(sample)!, surfaces[name], dark);
      const accent = parseHex(out.accent)!;
      assert.ok(contrastRatio(accent, surfaces[name]) >= 4.5, `${sample}: accent on surface`);
      assert.ok(contrastRatio(parseHex(out.onAccent)!, accent) >= 4.5, `${sample}: label on accent`);
      assert.ok(contrastRatio(parseHex(out.onAccent)!, parseHex(out.hover)!) >= 4.5, `${sample}: label on hover stays readable`);
    }
  });
}

test('a colour that already reads is kept as it is', () => {
  assert.equal(deriveAccent(parseHex('#0b5cad')!, surfaces.light, false).accent, '#0b5cad');
});
