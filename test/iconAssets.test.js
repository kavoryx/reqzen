// App icon assets (S50 follow-up): the macOS icon follows the Apple icon grid, so Reqzen sits at the same size as other apps in
// the Dock and Finder. A full-bleed icon looks too large next to them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const root = path.join(__dirname, '..');

/** Decodes an 8-bit RGBA, non-interlaced PNG far enough to read its alpha channel. */
function readAlpha(file) {
  const data = fs.readFileSync(file);
  assert.equal(data.subarray(1, 4).toString(), 'PNG');
  let offset = 8; let width = 0; let height = 0; const parts = [];
  while (offset < data.length) {
    const length = data.readUInt32BE(offset); const type = data.subarray(offset + 4, offset + 8).toString();
    const body = data.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') { width = body.readUInt32BE(0); height = body.readUInt32BE(4); assert.equal(body[8], 8, '8-bit'); assert.equal(body[9], 6, 'RGBA'); assert.equal(body[12], 0, 'not interlaced'); }
    if (type === 'IDAT') parts.push(body);
    offset += 12 + length;
  }
  const raw = zlib.inflateSync(Buffer.concat(parts));
  const stride = width * 4; const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]; const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x += 1) {
      const left = x >= 4 ? pixels[y * stride + x - 4] : 0; const up = y > 0 ? pixels[(y - 1) * stride + x] : 0; const upLeft = x >= 4 && y > 0 ? pixels[(y - 1) * stride + x - 4] : 0;
      let value = line[x];
      if (filter === 1) value += left; else if (filter === 2) value += up; else if (filter === 3) value += Math.floor((left + up) / 2);
      else if (filter === 4) { const p = left + up - upLeft; const pa = Math.abs(p - left); const pb = Math.abs(p - up); const pc = Math.abs(p - upLeft); value += pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft; }
      pixels[y * stride + x] = value & 255;
    }
  }
  const alpha = (x, y) => pixels[y * stride + x * 4 + 3];
  return { width, height, alpha };
}

/** The box that holds every pixel above the given alpha. */
function bounds({ width, height, alpha }, threshold) {
  let left = width; let top = height; let right = -1; let bottom = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (alpha(x, y) > threshold) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
  return { left, top, right, bottom };
}

test('the macOS icon is 1024 x 1024 with the art on the 824-point icon grid and room for the shadow', () => {
  const icon = readAlpha(path.join(root, 'build', 'icon-mac.png'));
  assert.equal(icon.width, 1024);
  assert.equal(icon.height, 1024);
  const art = bounds(icon, 200);
  assert.ok(art.left >= 96 && art.left <= 106, `left ${art.left}`);
  assert.ok(art.top >= 96 && art.top <= 106, `top ${art.top}`);
  assert.ok(art.right >= 917 && art.right <= 927, `right ${art.right}`);
  assert.ok(art.bottom >= 917 && art.bottom <= 927, `bottom ${art.bottom}`);
  const everything = bounds(icon, 0);
  assert.ok(everything.left >= 40 && everything.top >= 40 && everything.right <= 984 && everything.bottom <= 984, 'the shadow stays inside the canvas');
});

test('the window and Windows icon is a square image of at least 512 pixels', () => {
  const icon = readAlpha(path.join(root, 'build', 'icon.png'));
  assert.equal(icon.width, icon.height);
  assert.ok(icon.width >= 512);
});

test('the Dock uses the macOS icon, the installer ships both icons, and background test runs hide the Dock icon', () => {
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  assert.match(main, /build', 'icon-mac\.png'/);
  assert.match(main, /REQZEN_E2E_HIDDEN === '1'/);
  assert.match(main, /app\.dock\.hide\(\)/);
  const release = require('../release.config.json');
  assert.equal(release.installer.mac.icon, 'build/icon-mac.png');
  assert.ok(release.installer.fileOptions.files.includes('build/icon-mac.png'));
  assert.ok(release.installer.fileOptions.files.includes('build/icon.png'));
});
