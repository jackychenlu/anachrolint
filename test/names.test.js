import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkFacts, checkFiles, checkNames, loadNames, loadPacks, scanText } from '../src/index.js';

const packs = Object.fromEntries(loadPacks().map((p) => [p.library, p]));
function names(library, version, code, file = 'a.js', context = {}) {
  const pack = packs[library];
  const { facts } = scanText(file, code, pack);
  return checkNames(pack, version, facts, { found: checkFacts(pack, version, facts), ...context });
}
const brief = (...args) => names(...args).map((f) => `${f.stage} ${f.code}`);

test('the tables start and end where the rules do', () => {
  for (const pack of Object.values(packs)) {
    const { releases } = loadNames(pack.library);
    assert.equal(releases[0], pack.oldest);
    assert.equal(releases.at(-1), pack.latestChecked);
  }
});

test('names that this release does not have yet, no longer has, or that never existed', () => {
  const [f] = names('three', '0.130.0', `import { BatchedMesh } from 'three';`);
  assert.deepEqual([f.rule, f.stage, f.since, f.level], ['three/unknown-name', 'missing', '0.159.0', 'error']);
  assert.match(f.source, /releases\/tag\/r159$/);
  const [gone] = names('three', '0.130.0', `import * as THREE from 'three';\nnew THREE.CubeGeometry(1, 1, 1);`);
  assert.deepEqual([gone.stage, gone.since, gone.fix], ['removed', '0.125.0', 'Use BoxGeometry.']);
  const [never] = names('three', '0.180.0', `import { Vector33 } from 'three';`);
  assert.deepEqual([never.stage, never.since, never.fix], ['unknown', null, 'Did you mean Vector3?']);
  assert.deepEqual(brief('three', '0.180.0', `import * as THREE from 'three';\nnew THREE.Mesh(new THREE.BoxGeometry(), THREE.DoubleSide);\nTHREE.MathUtils.lerp(0, 1, 2);`), []);
});

test('says where a name really lives', () => {
  const fix = (version, code) => names('three', version, code)[0].fix;
  assert.equal(fix('0.180.0', `import { RoundedBoxGeometry } from 'three';`), `Import RoundedBoxGeometry from 'three/addons/geometries/RoundedBoxGeometry.js'.`);
  assert.equal(fix('0.130.0', `import { GLTFLoader } from 'three';`), `Import GLTFLoader from 'three/examples/jsm/loaders/GLTFLoader.js'.`);
  assert.equal(fix('0.180.0', `import { WebGPURenderer } from 'three';`), `Import WebGPURenderer from 'three/webgpu'.`);
  assert.equal(fix('0.180.0', `import { OrbitControls } from 'three/addons/OrbitControls.js';`), `Import it from 'three/addons/controls/OrbitControls.js'.`);
  assert.equal(fix('0.180.0', `import { glslFn } from 'three/webgpu';`), `Import glslFn from 'three/tsl'.`);
  assert.equal(names('phaser', '3.90.0', `import Phaser from 'phaser';\nnew Phaser.Rectangle(0, 0, 1, 1);`)[0].fix, 'Use Phaser.Geom.Rectangle.');
});

test('add-on files and their names', () => {
  assert.deepEqual(brief('three', '0.130.0', `import { FontLoader } from 'three/examples/jsm/loaders/FontLoader.js';`), ['missing three/examples/jsm/loaders/FontLoader.js']);
  assert.deepEqual(brief('three', '0.180.0', `import { BoxLineGeometry, BoxLine } from 'three/addons/geometries/BoxLineGeometry.js';`), ['unknown BoxLine']);
  const early = `import { OrbitControls } from 'three/addons/controls/OrbitControls.js';`;
  assert.equal(names('three', '0.130.0', early)[0].fix, 'Write three/examples/jsm/controls/OrbitControls.js.');
  assert.deepEqual(brief('three', '0.130.0', early, 'a.js', { ownPaths: true }), []);
  assert.deepEqual(brief('three', '0.180.0', `import x from 'three/addons/libs/anything.js';\nimport './jsm/shaders/MyShader.js';\nimport { Mine } from './jsm/loaders/GLTFLoader.js';`), []);
});

test('a default import is not a list of names', () => {
  assert.deepEqual(brief('three', '0.180.0', `import WebGL from 'three/addons/capabilities/WebGL.js';\nWebGL.isWebGL2Available();\nimport('three').then((m) => m);`), []);
});

test('Phaser names are followed through every level', () => {
  const code = (line) => `import Phaser from 'phaser';\n${line}`;
  assert.deepEqual(brief('phaser', '3.90.0', code('Phaser.Math.Clamp(1, 2, 3); Phaser.Math.RND.pick([]); Phaser.Math.Vector2.ZERO; Phaser.Input.Keyboard.KeyCodes.SPACE; Phaser.AUTO; Phaser.Scale.FIT; Phaser.Renderer.WebGL.WebGLRenderer;')), []);
  assert.deepEqual(brief('phaser', '3.90.0', code('Phaser.Math.clamp(1, 2, 3); Phaser.Input.Keyboard.KeyCodes.SPACEBAR;')), ['unknown Phaser.Math.clamp', 'unknown Phaser.Input.Keyboard.KeyCodes.SPACEBAR']);
  assert.deepEqual(brief('phaser', '3.11.0', code('Phaser.Scale.FIT;')), ['missing Phaser.Scale.FIT']);
  assert.equal(names('phaser', '3.90.0', code('Phaser.Physics.Impact.Body;'))[0].fix, 'Impact physics is gone. Use Arcade or Matter physics.');
});

test('names that only exist as TypeScript types are left alone', () => {
  const code = `import { Mesh, BufferGeometryEventMap, Intersection } from 'three';\nimport type { Whatever } from 'three';\nexport function f(a: Intersection, b: THREE.Nothing): BufferGeometryEventMap { return new Mesh() as never; }`;
  assert.deepEqual(brief('three', '0.180.0', code, 'a.ts'), []);
  assert.deepEqual(brief('three', '0.180.0', `import { Nothing } from 'three';\nnew Nothing();`, 'a.ts'), ['unknown Nothing']);
  assert.deepEqual(brief('phaser', '3.90.0', `import Phaser from 'phaser';\nconst c: Phaser.Types.Core.GameConfig = {};`, 'a.ts'), []);
});

test('scripts on a page may add their own names to THREE', () => {
  assert.deepEqual(brief('three', '0.128.0', `new THREE.OrbitControls(); new THREE.MeshLine(); new THREE.TextGeometry();`), []);
  assert.deepEqual(brief('three', '0.128.0', `new THREE.AgXToneMapping();`), ['missing THREE.AgXToneMapping']);
  const typo = names('three', '0.128.0', `const THREE = require('three');\nnew THREE.Vector33();`);
  assert.deepEqual([typo.length, typo[0].level, typo[0].fix], [1, 'warning', 'Did you mean Vector3?']);
  // With imports it is a mistake, unless a bundler points `three` at the page's own THREE.
  const code = `import * as THREE from 'three';\nnew THREE.OrbitControls();`;
  assert.equal(names('three', '0.128.0', code)[0].level, 'warning');
  assert.equal(names('three', '0.160.0', code).length, 0, 'the older rule answers this one');
});

test('checking whether something exists is not using it', () => {
  const code = `import * as THREE from 'three';\nif (THREE.Zork) THREE.Zork();\nconst has = typeof THREE.Zork === 'function';\nconst old = THREE.Zork !== undefined;\nTHREE.Mine = 1;\nTHREE.Mine;`;
  assert.deepEqual(brief('three', '0.180.0', code), []);
});

test('versions newer than the table are only judged by what was already gone', () => {
  assert.deepEqual(brief('three', '0.999.0', `import { Brandnew, CubeGeometry } from 'three';`), ['removed CubeGeometry']);
  assert.deepEqual(brief('phaser', '3.60.0-beta.4', `import Phaser from 'phaser';\nPhaser.GameObjects.NineSlice; Phaser.GameObjects.Particles.ParticleEmitterManager;`), []);
});

test('the rest of the project counts: names added elsewhere, three as an alias', () => {
  const run = (files) => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'anachrolint-')));
    for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(root, name), content);
    return checkFiles(Object.keys(files).map((f) => path.join(root, f)), { root }).findings.map((f) => `${f.stage} ${f.code}`);
  };
  const pkg = JSON.stringify({ dependencies: { three: '0.180.0', phaser: '3.90.0' } });
  const use = `import * as THREE from 'three';\nnew THREE.WebGPURenderer();`;
  assert.deepEqual(run({ 'package.json': pkg, 'a.js': use }), ['unknown THREE.WebGPURenderer']);
  assert.deepEqual(run({ 'package.json': pkg, 'a.js': use, 'vite.config.js': `export default { resolve: { alias: { three: 'three/webgpu' } } };` }), []);
  assert.deepEqual(run({ 'package.json': pkg, 'a.js': `import Phaser from 'phaser';\nnew Phaser.Juice();`, 'b.js': `Phaser.Juice = class {};` }), []);
});
