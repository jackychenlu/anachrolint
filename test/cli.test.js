import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { run } from '../src/cli.js';

const OLD = `import * as THREE from 'three';\nexport const g = new THREE.Geometry();\n`;

function folder(files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'anachrolint-')));
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), content);
  }
  return root;
}
function cli(cwd, ...args) {
  const out = [];
  const code = run(args, { cwd, write: (s) => out.push(s), writeError: (s) => out.push(s) });
  return { code, text: out.join('\n') };
}
const pkg = (v) => JSON.stringify({ dependencies: { three: v } });

test('exit codes: clean, broken, could not check', () => {
  assert.equal(cli(folder({ 'package.json': pkg('0.120.0'), 'a.js': OLD })).code, 0);
  const broken = cli(folder({ 'package.json': pkg('0.165.0'), 'src/a.js': OLD }));
  assert.equal(broken.code, 1);
  assert.match(broken.text, /src\/a\.js\n {2}2:22 {2}error {2}THREE\.Geometry is gone since r125, this project uses r165/);
  const unknown = cli(folder({ 'a.js': OLD }));
  assert.equal(unknown.code, 2);
  assert.match(unknown.text, /Pass --lib three@<version>/);
  assert.equal(cli(folder({ 'package.json': JSON.stringify({ dependencies: { phaser: '2.6.2' } }), 'a.js': `new Phaser.Game();` })).code, 2);
});

test('warnings only fail with --strict', () => {
  const dir = folder({ 'package.json': pkg('0.185.0'), 'a.js': `import { Clock } from 'three';\n` });
  assert.equal(cli(dir).code, 0);
  assert.equal(cli(dir, '--strict').code, 1);
});

test('--lib overrides, and rejects what it does not know', () => {
  const dir = folder({ 'a.js': OLD });
  assert.equal(cli(dir, '--lib', 'three@r120').code, 0);
  assert.equal(cli(dir, '--lib', 'three@0.165.0').code, 1);
  assert.match(cli(dir, '--lib', 'babylon@7').text, /Unknown library/);
  assert.equal(cli(dir, '--lib', 'three').code, 2);
  assert.equal(cli(dir, 'nope').code, 2);
  assert.equal(cli(dir, '--nope').code, 2);
});

test('--json is machine readable', () => {
  const report = JSON.parse(cli(folder({ 'package.json': pkg('0.165.0'), 'a.js': OLD }), '--json').text);
  assert.equal(report.findings[0].rule, 'three/geometry-class');
  assert.equal(report.findings[0].file, 'a.js');
  assert.match(report.findings[0].source, /^https:/);
});

test('ignore comments', () => {
  const at = (code) => cli(folder({ 'package.json': pkg('0.165.0'), 'a.js': code })).code;
  assert.equal(at(OLD.replace('();', '(); // anachrolint-ignore three/geometry-class')), 0);
  assert.equal(at(OLD.replace('export', '// anachrolint-ignore-next-line\nexport')), 0);
  assert.equal(at(`// anachrolint-ignore-file\n${OLD}`), 0);
  assert.equal(at(OLD.replace('();', '(); // anachrolint-ignore three/clock')), 1);
});

test('skips dependencies, copies of the library and generated bundles', () => {
  const bundle = `import * as THREE from 'three';${'const a=new THREE.Geometry();'.repeat(400)}`;
  const dir = folder({ 'package.json': pkg('0.165.0'), 'node_modules/x/a.js': OLD, 'dist/a.js': OLD, 'lib/three.module.js': OLD, 'public/app.js': bundle, 'a.js': `import 'three';` });
  const result = cli(dir);
  assert.equal(result.code, 0);
  assert.match(result.text, /Skipped 1 generated bundle/);
});

test('reads the version from a library file next to the page', () => {
  const dir = folder({ 'index.html': '<script src="js/three.min.js"></script><script src="game.js"></script>', 'js/three.min.js': 'const e="150";t.REVISION=e;', 'game.js': 'const g = new THREE.Geometry();' });
  assert.match(cli(dir).text, /game\.js\n.*is gone since r125, this project uses r150/);
});

test('files with a parse error are reported, not swallowed', () => {
  const result = cli(folder({ 'package.json': pkg('0.165.0'), 'a.js': `import 'three';\nconst = ;` }));
  assert.equal(result.code, 2);
  assert.match(result.text, /could not be parsed/);
});

test('Tiled tilesets ending in .tsx are not TypeScript', () => {
  assert.equal(cli(folder({ 'package.json': JSON.stringify({ dependencies: { phaser: '4.0.0' } }), 'tiles.tsx': '<?xml version="1.0"?>\n<tileset name="phaser"/>' })).code, 0);
});

test('--diff only looks at lines that changed', () => {
  const dir = folder({ 'package.json': pkg('0.165.0'), 'a.js': OLD });
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, stdio: 'pipe' });
  git('init', '-q');
  git('add', '.');
  git('commit', '-qm', 'one');
  assert.equal(cli(dir, '--diff').code, 0);
  fs.appendFileSync(path.join(dir, 'a.js'), 'export const f = new THREE.Face3();\n');
  const changed = cli(dir, '--diff');
  assert.equal(changed.code, 1);
  assert.match(changed.text, /Face3/);
  assert.doesNotMatch(changed.text, /THREE\.Geometry/);
  fs.writeFileSync(path.join(dir, 'new file.js'), OLD);
  assert.match(cli(dir, '--diff=HEAD').text, /new file\.js/);
  assert.equal(cli(dir, '--diff=missing').code, 2);
});

test('--rules lists every rule, --pack adds one', () => {
  const extra = { library: 'demo', language: 'javascript', packages: ['demo'], modules: [{ pattern: '^demo$', path: '' }], latestChecked: '2.0.0', rules: [{ id: 'old-call', title: 'Old call', removed: '2.0.0', match: [{ symbol: 'old' }], fix: 'Use fresh().', sources: [{ title: 'x', url: 'https://example.com' }] }] };
  const dir = folder({ 'demo.json': JSON.stringify(extra), 'package.json': JSON.stringify({ dependencies: { demo: '2.1.0' } }), 'a.js': `import { old } from 'demo';` });
  assert.match(cli(dir, '--rules').text, /phaser\/geom-point {2}\[removed 4\.0\.0\]/);
  assert.match(cli(dir, '--pack', 'demo.json').text, /old is gone since 2\.0\.0/);
});
