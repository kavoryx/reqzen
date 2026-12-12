const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { folderFromArgs, userArgs, describeFolder } = require('../../lib/openTarget');

test('the first existing folder wins; flags, files, missing paths and junk are skipped', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-open-'));
  const sub = path.join(dir, 'shop');
  fs.mkdirSync(sub);
  const file = path.join(dir, 'a.txt');
  fs.writeFileSync(file, 'x');
  assert.equal(folderFromArgs(['--inspect', file, path.join(dir, 'missing'), sub, dir]), sub);
  assert.equal(folderFromArgs(['shop'], { cwd: dir }), sub, 'relative paths resolve from the working folder');
  assert.equal(folderFromArgs([file]), null);
  assert.equal(folderFromArgs([]), null);
  assert.equal(folderFromArgs(null), null);
  assert.equal(folderFromArgs([undefined, 5, '', 'x'.repeat(5000)]), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the program is not a user argument, and the app folder and runner flags are never taken as the project', () => {
  assert.deepEqual(userArgs(['/electron', '--inspect=0', '/app', '/proj']), ['--inspect=0', '/app', '/proj']);
  assert.deepEqual(userArgs(null), []);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-open2-'));
  const app = path.join(dir, 'app');
  const project = path.join(dir, 'project');
  fs.mkdirSync(app);
  fs.mkdirSync(project);
  const argv = ['/electron', '--inspect=0', '--remote-debugging-port=0', app, project];
  assert.equal(folderFromArgs(userArgs(argv), { exclude: [app] }), project);
  assert.equal(folderFromArgs(userArgs(['/electron', '.']), { cwd: app, exclude: [app] }), null, 'electron . opens no project');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the page gets a short name, not the whole path', () => {
  assert.deepEqual(describeFolder('/Users/a/code/shop-service'), { folder: '/Users/a/code/shop-service', name: 'shop-service' });
  assert.equal(describeFolder('/').name, '/');
});
