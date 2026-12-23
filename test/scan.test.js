import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkFacts, loadPacks, scanText, stageAt } from '../src/index.js';

const packs = Object.fromEntries(loadPacks().map((p) => [p.library, p]));
const check = (library, version, code, file = 'a.jsx') => checkFacts(packs[library], version, scanText(file, code, packs[library]).facts);
const ids = (...args) => check(...args).map((f) => f.rule.split('/')[1]);

test('follows an object through fields, returns and destructuring', () => {
  const code = `import { WebGLRenderer } from 'three';
class App {
  constructor() { this.renderer = new WebGLRenderer(); }
  setup() { const { renderer } = this; renderer.outputEncoding = 1; }
}`;
  const [f] = check('three', '0.165.0', code);
  assert.equal(f.confidence, 'sure');
  assert.equal(f.line, 4);
});

test('reads types from TypeScript annotations', () => {
  const code = `import * as THREE from 'three';\nexport function setup(r: THREE.WebGLRenderer, t?: THREE.Texture | null) { r.outputEncoding = 1; t!.encoding = 1; }`;
  assert.deepEqual(ids('three', '0.165.0', code, 'a.ts'), ['renderer-output-encoding', 'texture-encoding']);
});

test('stays quiet about your own classes and objects', () => {
  assert.deepEqual(ids('three', '0.188.0', `import * as THREE from 'three';\nclass Clock {}\nnew Clock();\nclass Post { outputEncoding = 1; run() { return this.outputEncoding; } }\nnew Post().outputEncoding;`), []);
  assert.deepEqual(ids('three', '0.188.0', `const Three = { Geometry: 1 };\nconst n = { THREE: 3 };\nconsole.log(n.THREE.Geometry);`), []);
  assert.deepEqual(ids('phaser', '4.0.0', `import Phaser from 'phaser';\nclass Hero extends Phaser.GameObjects.Sprite { setTintFill() { return this; } hit() { this.setTintFill(); } }`), []);
});

test('a file that never touches the library is not judged by method names', () => {
  assert.deepEqual(ids('three', '0.188.0', `export const encode = (o) => { o.outputEncoding = 'three'; };`), []);
});

test('code that checks availability first is left alone', () => {
  const quiet = [
    `if ('outputColorSpace' in renderer) renderer.outputColorSpace = 1; else renderer.outputEncoding = 1;`,
    `if (typeof renderer.outputColorSpace === 'undefined') { renderer.outputEncoding = 1; }`,
    `if (parseInt(THREE.REVISION) < 152) renderer.outputEncoding = 1;`,
    `const old = threeRevision > 151 ? null : renderer.outputEncoding;`,
  ];
  for (const line of quiet) assert.deepEqual(ids('three', '0.165.0', `import * as THREE from 'three';\nconst renderer = new THREE.WebGLRenderer();\n${line}`), [], line);
});

test('an ordinary condition does not hide a problem', () => {
  const code = `import * as THREE from 'three';\nconst renderer = new THREE.WebGLRenderer();\nif (renderer.shadowMap) renderer.outputEncoding = 1;\nif (g instanceof THREE.Geometry) new THREE.Geometry();`;
  assert.deepEqual(ids('three', '0.165.0', code), ['renderer-output-encoding', 'geometry-class']);
});

test('Phaser scenes written as plain functions or with an unknown base class', () => {
  assert.deepEqual(ids('phaser', '3.90.0', `const config = { type: Phaser.AUTO, scene: { create } };\nfunction create() {\n  this.add.particles('fire');\n}`), ['particle-emitter-manager']);
  const [f] = check('phaser', '3.90.0', `import Phaser from 'phaser';\nimport Base from './Base';\nexport class A extends Base { create() { this.tweens.timeline({}); } }`);
  assert.equal(f.confidence, 'likely');
  assert.equal(f.level, 'warning');
});

test('reports the line inside a template string', () => {
  const [f] = check('three', '0.170.0', 'const frag = `\nvoid main() {\n  #include <encodings_fragment>\n}`;');
  assert.equal(f.line, 3);
  assert.equal(check('three', '0.170.0', 'void main() {\n#include <output_fragment>\n}', 'a.frag')[0].line, 2);
});

test('HTML pages: import maps, inline modules, commented-out scripts', () => {
  const html = `<!doctype html>
<!-- <script src="https://unpkg.com/three@0.90.0/build/three.min.js"></script> -->
<script type="importmap">{ "imports": { "three": "https://unpkg.com/three@0.170.0/build/three.module.js", "three/addons/": "https://unpkg.com/three@0.170.0/examples/jsm/" } }</script>
<script type="module">
  import * as THREE from 'three';
  const geometry = new THREE.BoxBufferGeometry(1, 1, 1);
</script>`;
  const scan = scanText('index.html', html, packs.three);
  assert.deepEqual(scan.versions, ['0.170.0']);
  const [f] = checkFacts(packs.three, '0.170.0', scan.facts);
  assert.deepEqual([f.line, f.column], [6, 24]);
});

test('a page with an old add-on URL is judged by the library it loads', () => {
  const html = `<script src="https://unpkg.com/three@0.138.0/build/three.min.js"></script>\n<script src="https://unpkg.com/three@0.104.0/examples/js/libs/stats.min.js"></script>`;
  const scan = scanText('index.html', html, packs.three);
  assert.deepEqual(scan.versions, ['0.138.0']);
  assert.deepEqual(checkFacts(packs.three, '0.188.0', scan.facts), []);
});

test('CDN styles give a version', () => {
  const of = (src, library = 'three') => scanText('i.html', `<script src="${src}"></script>`, packs[library]).versions;
  assert.deepEqual(of('https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js'), ['0.128.0']);
  assert.deepEqual(of('https://cdnjs.cloudflare.com/ajax/libs/three.js/0.160.0/three.module.min.js'), ['0.160.0']);
  assert.deepEqual(of('../libs/three/v112/three.min.js'), ['0.112.0']);
  assert.deepEqual(of('//cdn.jsdelivr.net/npm/phaser@3.55.2/dist/phaser.min.js', 'phaser'), ['3.55.2']);
});

test('test builds of the release that made the change are not judged by it', () => {
  const rule = { added: undefined, removed: '3.60.0' };
  assert.equal(stageAt(rule, '3.60.0-beta.3'), null);
  assert.equal(stageAt(rule, '3.60.0-rc.1'), 'removed');
  assert.equal(stageAt({ added: '3.60.0' }, '3.60.0-beta.3'), null);
});

test('Vue and Svelte components', () => {
  const vue = `<template><div/></template>\n<script setup lang="ts">\nimport { Clock } from 'three';\n</script>`;
  assert.equal(check('three', '0.185.0', vue, 'a.vue')[0].line, 3);
});
