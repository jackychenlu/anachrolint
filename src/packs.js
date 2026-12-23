import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BUILT_IN = fileURLToPath(new URL('../packs/', import.meta.url));

/** Loads the built-in rule packs plus any extra pack files given by path. */
export function loadPacks(extraFiles = []) {
  const files = fs
    .readdirSync(BUILT_IN)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => path.join(BUILT_IN, f));
  return [...files, ...extraFiles].map((file) => {
    const pack = JSON.parse(fs.readFileSync(file, 'utf8'));
    return preparePack(pack);
  });
}

export function preparePack(pack) {
  for (const key of ['library', 'language', 'rules']) {
    if (!pack[key]) throw new Error(`Rule pack is missing "${key}"`);
  }
  return {
    types: {},
    names: {},
    fluent: null,
    globals: [],
    packages: [],
    modules: [],
    companions: [],
    ...pack,
    modulePatterns: (pack.modules ?? []).map((m) => ({ ...m, regex: new RegExp(m.pattern) })),
    mentionsRegex: new RegExp(pack.mentions ?? '', 'i'),
    fluentRegex: pack.fluent ? new RegExp(pack.fluent) : null,
  };
}

/**
 * Maps an import specifier or URL to a path inside the library.
 * `three/addons/loaders/GLTFLoader.js` and a CDN URL to the same file both
 * become `examples/jsm/loaders/GLTFLoader.js`. The main entry is ''.
 */
export function resolveModule(pack, specifier) {
  for (const { regex, path: target } of pack.modulePatterns) {
    const m = regex.exec(specifier);
    if (!m) continue;
    const inner = target.replace(/\$(\w+)/g, (_, name) => m.groups?.[name] ?? '');
    return { path: inner, version: m.groups?.version ?? null };
  }
  return null;
}

/** True for the library itself, false for its add-ons. */
export const isCore = (path) => path === '' || /^build\//.test(path);

/** Walks the `extends` chain that the pack declares for a type. */
export function isA(pack, type, wanted) {
  for (let t = type, i = 0; t && i < 20; i++) {
    if (t === wanted) return true;
    t = pack.types[t]?.extends;
  }
  return false;
}

/** Looks a property or return type up on a type and its ancestors. */
export function lookup(pack, type, table, name) {
  for (let t = type, i = 0; t && i < 20; i++) {
    const hit = pack.types[t]?.[table]?.[name];
    if (hit) return hit;
    t = pack.types[t]?.extends;
  }
  return null;
}
