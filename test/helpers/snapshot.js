// Tiny snapshot helper for characterisation tests. Snapshots are plain JSON files under test/__snapshots__/.
// A test fails when the value differs. To accept an intended change, run the tests with UPDATE_SNAPSHOTS=1 and review the diff.
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');

const DIR = path.join(__dirname, '..', '__snapshots__');

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

function expectSnapshot(name, value) {
  const file = path.join(DIR, `${name}.json`);
  const actual = `${JSON.stringify(stable(value), null, 2)}\n`;
  if (process.env.UPDATE_SNAPSHOTS === '1' || !fs.existsSync(file)) {
    if (process.env.UPDATE_SNAPSHOTS !== '1') {
      assert.fail(`Missing snapshot ${name}. Run the tests once with UPDATE_SNAPSHOTS=1 to create it, then review and commit it.`);
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, actual);
    return;
  }
  assert.equal(actual, fs.readFileSync(file, 'utf8'), `Snapshot ${name} changed. If the change is intended, run with UPDATE_SNAPSHOTS=1 and review the diff.`);
}

/** Describes the structure of a JSON value (keys and types) without its data, so on-disk shapes can be locked. */
function shapeOf(value) {
  if (Array.isArray(value)) {
    const merged = value.map(shapeOf);
    if (merged.length === 0) return ['empty'];
    const objects = merged.filter((m) => m && typeof m === 'object' && !Array.isArray(m));
    if (objects.length === merged.length) {
      const keys = new Set(objects.flatMap((o) => Object.keys(o)));
      return [Object.fromEntries([...keys].sort().map((k) => [k, objects.find((o) => k in o)[k]]))];
    }
    return [merged[0]];
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, shapeOf(value[k])]));
  }
  return value === null ? 'null' : typeof value;
}

module.exports = { expectSnapshot, shapeOf, stable };
