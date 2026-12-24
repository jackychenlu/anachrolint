// Writes packs/names/<library>.json: every name that a library exports, and
// the releases it is in. Reads the packages from npm, nothing is executed.
//
//   node scripts/build-names.mjs [library]
import fs from 'node:fs';
import path from 'node:path';
import { parse } from '@babel/parser';
import { loadPacks } from '../src/index.js';
import { compareVersions } from '../src/version.js';
import { download, releases } from './packages.mjs';

const read = (file) => parse(fs.readFileSync(file, 'utf8'), { sourceType: 'unambiguous', errorRecovery: true }).program.body;
const keyName = (node) => node.name ?? node.value;

function filesUnder(dir, prefix = '') {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name), `${prefix}${e.name}/`) : `${prefix}${e.name}`));
}

// --- three.js: ES modules ---------------------------------------------------

/** Names that an ES module exports. A `export *` is followed when it stays inside the package. */
function moduleExports(file, seen = new Set()) {
  const names = new Set();
  if (seen.has(file) || !fs.existsSync(file)) return names;
  seen.add(file);
  for (const node of read(file)) {
    if (node.type === 'ExportDefaultDeclaration') names.add('default');
    if (node.type === 'ExportAllDeclaration') {
      if (!node.source.value.startsWith('.')) throw new Error(`${file} re-exports ${node.source.value}`);
      for (const n of moduleExports(path.resolve(path.dirname(file), node.source.value), seen)) if (n !== 'default') names.add(n);
    }
    if (node.type !== 'ExportNamedDeclaration') continue;
    for (const s of node.specifiers) names.add(keyName(s.exported));
    const d = node.declaration;
    if (d?.id) names.add(d.id.name);
    for (const v of d?.declarations ?? []) {
      if (v.id.type === 'Identifier') names.add(v.id.name);
      else if (v.id.type === 'ObjectPattern') for (const p of v.id.properties) names.add(keyName(p.value));
      else throw new Error(`${file} exports a pattern that is not understood`);
    }
  }
  return names;
}

function three(dir) {
  const modules = { '': moduleExports(path.join(dir, 'build/three.module.js')) };
  for (const entry of ['webgpu', 'tsl']) {
    const file = path.join(dir, `build/three.${entry}.js`);
    const offered = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).exports?.[`./${entry}`];
    if (offered && fs.existsSync(file)) modules[entry] = moduleExports(file);
  }
  // The files in libs/ are other projects, copied in.
  for (const f of filesUnder(path.join(dir, 'examples/jsm'))) if (f.endsWith('.js') && !f.startsWith('libs/')) modules[`examples/jsm/${f}`] = moduleExports(path.join(dir, 'examples/jsm', f));
  const scripts = new Set();
  for (const f of filesUnder(path.join(dir, 'examples/js'))) {
    if (!f.endsWith('.js') || f.startsWith('libs/')) continue;
    for (const [, name] of fs.readFileSync(path.join(dir, 'examples/js', f), 'utf8').matchAll(/\bTHREE\.(\w+)\s*=(?!=)/g)) scripts.add(name);
  }
  modules.scripts = scripts;
  return modules;
}

// --- Phaser: a tree of CommonJS objects ---------------------------------------

/**
 * Works out what `require(file)` returns, as far as it is a plain object of
 * further modules. Everything else (classes, functions, numbers) is a leaf.
 * @returns {Map<string, any> | null}
 */
function commonObject(file, cache) {
  const target = [file, `${file}.js`, path.join(file, 'index.js')].find((f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile());
  if (!target) return null;
  if (cache.has(target)) return cache.get(target);
  cache.set(target, null);
  const vars = new Map();
  let result = null;
  const isExports = (node) => node.type === 'MemberExpression' && node.object.name === 'module' && node.property.name === 'exports';
  const evaluate = (node) => {
    if (!node) return null;
    if (node.type === 'Identifier') return vars.get(node.name) ?? null;
    if (node.type === 'ObjectExpression') {
      const object = new Map();
      for (const p of node.properties) if (!p.computed && p.key) object.set(String(keyName(p.key)), evaluate(p.value ?? null));
      return object;
    }
    if (isExports(node)) return result;
    if (node.type === 'MemberExpression' && !node.computed) return evaluate(node.object)?.get(node.property.name) ?? null;
    if (node.type !== 'CallExpression') return null;
    if (node.callee.name === 'require') return node.arguments[0].value.startsWith('.') ? commonObject(path.resolve(path.dirname(target), node.arguments[0].value), cache) : null;
    if (node.callee.name === 'Extend') {
      const merged = new Map();
      for (const part of node.arguments.filter((a) => a.type !== 'BooleanLiteral').map(evaluate)) {
        if (!part) throw new Error(`${target}: cannot follow Extend()`);
        for (const [k, v] of part) merged.set(k, v);
      }
      return merged;
    }
    return null;
  };
  const run = (body) => {
    for (const node of body) {
      if (node.type === 'VariableDeclaration') for (const d of node.declarations) vars.set(d.id.name, evaluate(d.init));
      if (node.type === 'IfStatement') run(node.consequent.body ?? [node.consequent]);
      if (node.type === 'ExpressionStatement' && node.expression.type === 'CallExpression' && node.expression.callee.name === 'Extend') {
        // Extend(true, target, source) adds to the target itself.
        const [into, ...more] = node.expression.arguments.slice(1).map(evaluate);
        for (const part of more) for (const [k, v] of part) into.set(k, v);
      }
      if (node.type !== 'ExpressionStatement' || node.expression.type !== 'AssignmentExpression') continue;
      const { left, right } = node.expression;
      const value = evaluate(right);
      if (left.type === 'Identifier') vars.set(left.name, value);
      else if (isExports(left)) result = value;
      else if (!left.computed) evaluate(left.object)?.set(left.property.name, value);
    }
  };
  run(read(target));
  cache.set(target, result);
  return result;
}

function phaser(dir) {
  const names = new Set();
  const walk = (object, prefix) => {
    for (const [name, value] of object) {
      names.add(prefix + name + (value?.size ? '.' : ''));
      if (value?.size) walk(value, `${prefix}${name}.`);
    }
  };
  walk(commonObject(path.join(dir, 'src/phaser.js'), new Map()), '');
  return { '': names };
}

// --- Output ---------------------------------------------------------------------

const readers = { three, phaser };
const only = process.argv[2];
for (const pack of loadPacks().filter((p) => readers[p.library] && (!only || p.library === only))) {
  const all = (await releases(pack.packages[0])).filter((v) => compareVersions(v, pack.oldest) >= 0);
  /** module -> name -> indexes of the releases that have it */
  const found = new Map();
  const queue = all.map((version, index) => ({ version, index }));
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let job; (job = queue.shift()); ) {
        const modules = readers[pack.library](await download(pack.packages[0], job.version));
        for (const [module, names] of Object.entries(modules)) {
          if (!found.has(module)) found.set(module, new Map());
          // '' is the module itself, so that files without exports count too.
          for (const name of ['', ...names]) {
            if (!found.get(module).has(name)) found.get(module).set(name, []);
            found.get(module).get(name).push(job.index);
          }
        }
      }
    }),
  );

  /** Names grouped by the stretches of releases they are in: `{ "0-": "Mesh Scene", "0-52": "Geometry" }`. */
  const pack1 = (names) => {
    const groups = {};
    for (const name of [...names.keys()].sort()) {
      const indexes = names.get(name).sort((a, b) => a - b);
      const spans = [];
      for (const i of indexes) {
        if (spans.at(-1)?.[1] === i) spans.at(-1)[1]++;
        else spans.push([i, i + 1]);
      }
      const key = spans.map(([from, to]) => `${from}-${to === all.length ? '' : to}`).join(',');
      (groups[key] ??= []).push(name || '*');
    }
    return Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.join(' ')]));
  };
  const modules = Object.fromEntries([...found.keys()].sort().filter((m) => m !== 'scripts').map((m) => [m, pack1(found.get(m))]));
  const scripts = found.get('scripts');
  const out = { library: pack.library, releases: all, modules, ...(scripts && { scripts: [...scripts.keys()].filter(Boolean).sort().join(' '), scriptsUntil: Math.max(...[...scripts].filter(([n]) => n).flatMap(([, at]) => at)) + 1 }) };
  const file = new URL(`../packs/names/${pack.library}.json`, import.meta.url);
  fs.mkdirSync(new URL('.', file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(out, null, 1)}\n`);
  console.log(`${pack.library}: ${all.length} releases up to ${all.at(-1)}, ${found.get('').size - 1} names in the main entry, ${Object.keys(modules).length - 1} other files`);
}
