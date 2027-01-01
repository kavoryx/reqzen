// A feature is not done until a person-level end-to-end test covers it. Every IPC area must name the Playwright spec(s) that
// exercise it (e2e/coverage.json). Adding an area without one, or deleting a spec that is still listed, fails here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { AREAS } = require('../lib/ipc');

const root = path.join(__dirname, '..');
const coverage = JSON.parse(fs.readFileSync(path.join(root, 'e2e', 'coverage.json'), 'utf8'));

test('every IPC area is covered by an end-to-end spec or an explicit gap with a reason', () => {
  const missing = AREAS.filter((area) => !coverage.areas[area] && !coverage.gaps[area]);
  assert.deepEqual(missing, [], 'add the area to e2e/coverage.json with its spec');
  for (const area of Object.keys(coverage.areas)) assert.ok(AREAS.includes(area), `${area} is listed but is not an IPC area`);
  for (const [area, reason] of Object.entries(coverage.gaps)) assert.ok(typeof reason === 'string' && reason.length > 20, `gap ${area} needs a reason`);
});

test('every listed spec exists and contains tests', () => {
  for (const [area, specs] of Object.entries(coverage.areas)) {
    assert.ok(Array.isArray(specs) && specs.length > 0, area);
    for (const spec of specs) {
      const file = path.join(root, 'e2e', spec);
      assert.ok(fs.existsSync(file), `${area}: e2e/${spec} does not exist`);
      assert.match(fs.readFileSync(file, 'utf8'), /\btest\(/, `${spec} has no tests`);
    }
  }
});

test('every spec file is used by at least one area or is a cross-cutting check', () => {
  const crossCutting = new Set(['a11y.spec.ts', 'a11y-pass.spec.ts', 'visual.spec.ts', 'links.spec.ts', 'typography.spec.ts', 'responsive-windows.spec.ts', 'clipboard.spec.ts', 'request-environment-curl.spec.ts', 'graphql-trailing-slash.spec.ts', 'menu.spec.ts', 'materials.spec.ts', 'integration.spec.ts', 'large-response.spec.ts', 'perf.spec.ts', 'cookies.spec.ts', 'graphql-schema.spec.ts', 'graphql-builder.spec.ts', 'graphql-paging.spec.ts']);
  const used = new Set(Object.values(coverage.areas).flat());
  const orphans = fs.readdirSync(path.join(root, 'e2e')).filter((f) => f.endsWith('.spec.ts') && !used.has(f) && !crossCutting.has(f));
  assert.deepEqual(orphans, [], 'a spec that no area lists');
});
