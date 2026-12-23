import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ProjectVersions, readBun, readNpm, readPnpm, readYarn } from '../src/project.js';
import { compareVersions, rangeFloor, versionLabel } from '../src/version.js';

function project(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'anachrolint-'));
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  }
  return root;
}
const find = (root, dir = '.') => new ProjectVersions(root).resolve(path.join(root, dir), ['three']);

test('npm lockfiles, old and new', () => {
  assert.equal(readNpm(JSON.stringify({ packages: { 'node_modules/three': { version: '0.160.1' } } }), 'three', '^0.160.0', ''), '0.160.1');
  assert.equal(readNpm(JSON.stringify({ dependencies: { three: { version: '0.120.1' } } }), 'three', '^0.120.0', ''), '0.120.1');
  const nested = { packages: { 'node_modules/three': { version: '0.160.1' }, 'packages/old/node_modules/three': { version: '0.120.0' } } };
  assert.equal(readNpm(JSON.stringify(nested), 'three', '*', 'packages/old'), '0.120.0');
});

test('yarn lockfiles, classic and berry', () => {
  const classic = '# yarn lockfile v1\n\nthree-stdlib@^2.0.0:\n  version "2.1.0"\n\nthree@^0.120.0:\n  version "0.120.1"\n\nthree@^0.160.0, three@^0.160.1:\n  version "0.160.1"\n';
  assert.equal(readYarn(classic, 'three', '^0.160.1'), '0.160.1');
  assert.equal(readYarn(classic, 'three', '^0.120.0'), '0.120.1');
  assert.equal(readYarn(classic, 'three', '^9.0.0'), null);
  assert.equal(readYarn('"three@npm:^0.160.0":\n  version: 0.160.1\n  resolution: "three@npm:0.160.1"\n', 'three', '^0.160.0'), '0.160.1');
});

test('pnpm lockfiles', () => {
  const v9 = "lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    dependencies:\n      phaser:\n        specifier: ^4.0.0\n        version: 4.1.0\n\n  apps/web:\n    dependencies:\n      three:\n        specifier: ^0.160.0\n        version: 0.160.1(patch)\n\npackages:\n\n  three@0.150.0:\n    resolution: {}\n\n  three@0.160.1:\n    resolution: {}\n";
  assert.equal(readPnpm(v9, 'three', '^0.160.0', 'apps/web'), '0.160.1');
  assert.equal(readPnpm(v9, 'phaser', '^4.0.0', ''), '4.1.0');
  assert.equal(readPnpm("lockfileVersion: 5.4\n\nspecifiers:\n  three: ^0.140.0\n\ndependencies:\n  three: 0.140.2\n\npackages:\n\n  /three/0.140.2:\n    dev: false\n", 'three', '^0.140.0', ''), '0.140.2');
});

test('bun lockfile', () => assert.equal(readBun('{\n  "packages": {\n    "three": ["three@0.170.0", "", {}, "sha512"],\n  }\n}', 'three'), '0.170.0'));

test('lockfile beats the range, the range is the last resort', () => {
  const manifest = { dependencies: { three: '^0.160.0' } };
  const lock = { packages: { 'node_modules/three': { version: '0.160.1' } } };
  assert.deepEqual(find(project({ 'package.json': manifest, 'package-lock.json': lock })), { version: '0.160.1', from: 'package-lock.json' });
  assert.equal(find(project({ 'package.json': manifest, 'node_modules/three/package.json': { version: '0.160.0' } })).from, 'node_modules');
  assert.deepEqual(find(project({ 'package.json': manifest })), { version: '0.160.0', from: 'package.json "^0.160.0", no lockfile' });
  assert.equal(find(project({ 'package.json': { dependencies: { three: 'latest' } } })), null);
});

test('a stale lockfile that contradicts package.json is ignored', () => {
  const root = project({
    'package-lock.json': { packages: { 'packages/a/node_modules/three': { version: '0.187.0' } } },
    'package.json': { private: true },
    'packages/a/package.json': { devDependencies: { three: '^0.187.0' } },
    'packages/a/package-lock.json': { packages: { 'node_modules/three': { version: '0.165.0' } } },
  });
  assert.equal(find(root, 'packages/a').version, '0.187.0');
});

test('a peer range only counts when nothing is really installed', () => {
  const files = { 'package.json': { dependencies: { three: '0.187.0' } }, 'lib/package.json': { peerDependencies: { three: '>=0.162.0' } } };
  assert.equal(find(project(files), 'lib').version, '0.187.0');
  assert.equal(find(project({ 'package.json': files['lib/package.json'] })).version, '0.162.0');
});

test('the library checks against itself', () => assert.equal(find(project({ 'package.json': { name: 'three', version: '0.188.0' } })).version, '0.188.0'));

test('ranges, ordering and labels', () => {
  assert.equal(rangeFloor('^3.60.0 || ^4.0.0'), '4.0.0');
  assert.equal(rangeFloor('0.160.x'), '0.160.0');
  assert.equal(rangeFloor('npm:super-three@0.173.5'), '0.173.5');
  assert.equal(rangeFloor('*'), null);
  assert.equal(rangeFloor('github:mrdoob/three.js'), null);
  assert.ok(compareVersions('0.99.0', '0.160.0') < 0);
  assert.equal(versionLabel({ versionLabel: 'r{minor}' }, '0.160.1'), 'r160');
});
