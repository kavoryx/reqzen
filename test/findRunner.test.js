// The project finder runs off the main thread and gives the same answer as running it in place.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const projectFinder = require('../lib/projectFinder');
const { findProjectsOffThread } = require('../lib/findRunner');
const samples = require('./sample-projects');

test('the worker finds exactly what the finder finds in place', async () => {
  const parent = samples.makeParent({ include: samples.supported() });
  try {
    const inPlace = projectFinder.findProjects(parent, null, { scanMode: 'automatic' });
    const offThread = await findProjectsOffThread(parent, null, { scanMode: 'automatic' });
    assert.deepEqual(offThread, inPlace);
    assert.equal(offThread.projects.length, samples.supported().length);
  } finally { fs.rmSync(parent, { recursive: true, force: true }); }
});

test('a worker that cannot run falls back to an error, and a slow one is stopped', async () => {
  const missing = path.join(os.tmpdir(), 'reqzen-no-such-worker.js');
  await assert.rejects(findProjectsOffThread(os.tmpdir(), null, {}, { workerFile: missing }));
  const slow = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-slow-')), 'slow.js');
  fs.writeFileSync(slow, 'setInterval(() => {}, 1000);');
  try {
    await assert.rejects(findProjectsOffThread(os.tmpdir(), null, {}, { workerFile: slow, budgetMs: 200 }), (error) => error.code === 'timeout' && /took too long/.test(error.message));
  } finally { fs.rmSync(path.dirname(slow), { recursive: true, force: true }); }
});
