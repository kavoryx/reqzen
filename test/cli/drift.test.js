'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { cli, workspace } = require('./helpers');

function twoSnapshots(w, mutate) {
  const next = JSON.parse(JSON.stringify(w.snapshot));
  mutate(next);
  w.write('next.json', next);
}

test('drift: identical snapshots are no drift (exit 0)', async () => {
  const w = await workspace();
  try {
    w.write('same.json', w.snapshot);
    const r = await cli(['drift', 'snap.json', 'same.json'], { cwd: w.dir });
    assert.equal(r.exit, 0);
    assert.match(r.out, /No drift\./);
  } finally { await w.close(); }
});

test('drift: a removed operation is breaking (exit 2); an added one only fails with --fail-on any', async () => {
  const w = await workspace();
  try {
    twoSnapshots(w, (s) => { s.operations = s.operations.filter((o) => o.httpMethod !== 'DELETE'); });
    const removed = await cli(['drift', 'snap.json', 'next.json'], { cwd: w.dir });
    assert.equal(removed.exit, 2);
    assert.match(removed.out, /Removed \(1\)/);
    assert.match(removed.out, /DELETE \/shop\/v1\/items\/\{itemId\}  \[breaking\]/);
    assert.equal((await cli(['drift', 'snap.json', 'next.json', '--fail-on', 'none'], { cwd: w.dir })).exit, 0);
    const added = await cli(['drift', 'next.json', 'snap.json'], { cwd: w.dir });
    assert.equal(added.exit, 0);
    assert.match(added.out, /Added \(1\)/);
    assert.match(added.out, /none fail the check/);
    assert.equal((await cli(['drift', 'next.json', 'snap.json', '--fail-on', 'any'], { cwd: w.dir })).exit, 2);
  } finally { await w.close(); }
});

test('drift: a changed operation fails only with --fail-on any, and a bad --fail-on is a configuration error', async () => {
  const w = await workspace();
  try {
    twoSnapshots(w, (s) => { s.operations[0].summary = 'A new description'; });
    const normal = await cli(['drift', 'snap.json', 'next.json'], { cwd: w.dir });
    assert.equal(normal.exit, 0);
    assert.match(normal.out, /Changed \(1\)/);
    assert.equal((await cli(['drift', 'snap.json', 'next.json', '--fail-on', 'any'], { cwd: w.dir })).exit, 2);
    assert.equal((await cli(['drift', 'snap.json', 'next.json', '--fail-on', 'sometimes'], { cwd: w.dir })).exit, 3);
  } finally { await w.close(); }
});

test('drift: JSON and JUnit reports carry the findings; a bad or missing file is a configuration error', async () => {
  const w = await workspace();
  try {
    twoSnapshots(w, (s) => { s.operations = s.operations.slice(1); });
    const json = JSON.parse((await cli(['drift', 'snap.json', 'next.json', '--format', 'json'], { cwd: w.dir })).out);
    assert.equal(json.command, 'drift');
    assert.equal(json.removed.length, 1);
    assert.equal(json.breaking, true);
    assert.equal(json.failed, true);
    const junit = await cli(['drift', 'snap.json', 'next.json', '--format', 'junit'], { cwd: w.dir });
    assert.equal(junit.exit, 2);
    assert.match(junit.out, /<testsuite name="drift" tests="1" failures="1"/);
    assert.match(junit.out, /Removed \(breaking\)/);
    w.write('junk.json', '{not json');
    assert.equal((await cli(['drift', 'snap.json', 'junk.json'], { cwd: w.dir })).exit, 3);
    assert.equal((await cli(['drift', 'snap.json', 'missing.json'], { cwd: w.dir })).exit, 3);
  } finally { await w.close(); }
});

test('drift: GraphQL schema changes that can break a client are reported and fail the check', async () => {
  const w = await workspace();
  try {
    const base = JSON.parse(JSON.stringify(w.snapshot));
    base.services[0].graphqlSchema = { queryType: 'Query', types: { Query: { kind: 'object', fields: [{ name: 'item', typeRef: 'Item', args: [{ name: 'id', typeRef: 'ID!' }] }] }, Item: { kind: 'object', fields: [{ name: 'id', typeRef: 'ID!' }, { name: 'name', typeRef: 'String' }] } } };
    const next = JSON.parse(JSON.stringify(base));
    next.services[0].graphqlSchema.types.Item.fields = [{ name: 'id', typeRef: 'ID!' }];
    w.write('gbase.json', base); w.write('gnext.json', next);
    const r = await cli(['drift', 'gbase.json', 'gnext.json', '--format', 'json'], { cwd: w.dir });
    const report = JSON.parse(r.out);
    assert.ok(report.graphql.length >= 1, JSON.stringify(report.graphql));
    assert.ok(report.graphql.some((f) => f.severity === 'breaking'));
    assert.equal(r.exit, 2);
  } finally { await w.close(); }
});
