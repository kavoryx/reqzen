const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const packageJson = require('../package.json');
const config = require('../release.config.json');
const builderConfig = require('../electron-builder.config.cjs');

function template(value) {
  return value
    .replaceAll('${productName}', config.productName)
    .replaceAll('${version}', config.version);
}

test('release version and installer build settings use the shared config', () => {
  assert.equal(packageJson.version, config.version);
  assert.equal(builderConfig.productName, config.productName);
  assert.equal(builderConfig.extraMetadata.version, config.version);
  assert.equal(builderConfig.appId, config.installer.appId);
  assert.equal(builderConfig.artifactName, config.installer.artifactName);
  assert.equal(builderConfig.publish, null);
  assert.equal(builderConfig.mac.sign.hardenedRuntime, true);
  assert.equal(builderConfig.mac.sign.entitlements, 'build/entitlements.mac.plist');
  assert.equal(builderConfig.mac.sign.entitlementsInherit, 'build/entitlements.mac.plist');
});

test('installer artifacts are renamed with configured release filenames', (t) => {
  const assetRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-release-'));
  t.after(() => fs.rmSync(assetRoot, { recursive: true, force: true }));

  for (const artifact of config.artifacts) {
    const directory = path.join(assetRoot, artifact.directory);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, template(artifact.source)), '');
  }

  const result = spawnSync(
    process.execPath,
    [path.join(root, 'scripts', 'release-config.cjs'), 'label', assetRoot],
    { encoding: 'utf8' }
  );
  assert.equal(result.status, 0, result.stderr);

  for (const artifact of config.artifacts) {
    const directory = path.join(assetRoot, artifact.directory);
    assert.equal(fs.existsSync(path.join(directory, template(artifact.source))), false);
    assert.equal(fs.existsSync(path.join(directory, template(artifact.published))), true);
  }
});

test('release workflow checks out the requested tag for every job', () => {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8');
  const checkouts = workflow.match(/- uses: actions\/checkout@v4\n        with:\n          ref: refs\/tags\/\$\{\{ inputs\.release_tag \|\| github\.ref_name \}\}/g);
  assert.equal(checkouts?.length, 3);
});

for (const existing of [false, true]) {
  test(`release workflow ${existing ? 'uploads to an existing' : 'creates a new'} release`, (t) => {
    const workflow = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8');
    const script = workflow.split('      - name: Publish installers to GitHub Releases\n')[1]
      .split('        run: |\n')[1]
      .replace(/^          /gm, '');
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-publish-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    for (const [platform, filename] of [
      ['windows', 'windows.exe'],
      ['macos-x64', 'intel.dmg'],
      ['macos-arm64', 'apple.dmg']
    ]) {
      fs.mkdirSync(path.join(directory, 'release-assets', platform), { recursive: true });
      fs.writeFileSync(path.join(directory, 'release-assets', platform, filename), '');
    }

    const result = spawnSync('bash', ['-e', '-c', `
      gh() {
        if [ "$2" = view ]; then return "$RELEASE_EXISTS"; fi
        printf '%s\\n' "$@"
      }
      ${script}
    `], {
      cwd: directory,
      encoding: 'utf8',
      env: { ...process.env, RELEASE_TAG: 'v1.2.3', RELEASE_EXISTS: existing ? '0' : '1' }
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stdout.trim().split('\n'), [
      'release', existing ? 'upload' : 'create', 'v1.2.3',
      'release-assets/windows/windows.exe',
      'release-assets/macos-x64/intel.dmg',
      'release-assets/macos-arm64/apple.dmg',
      ...(existing ? ['--clobber'] : ['--title', 'v1.2.3', '--generate-notes', '--verify-tag'])
    ]);
  });
}
