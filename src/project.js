import fs from 'node:fs';
import path from 'node:path';
import { compareVersions, rangeFloor } from './version.js';

/**
 * Finds out which version of a package a file is really built against.
 * Order: lockfile, then the installed copy, then the lowest version the
 * package.json range allows. Each answer says where it came from.
 */
export class ProjectVersions {
  /** @param {string} root directory above which nothing is read */
  constructor(root) {
    this.root = path.resolve(root);
    this.cache = new Map();
  }

  /** @returns {{version: string, from: string} | null} */
  resolve(dir, packages) {
    const key = `${dir}\0${packages.join()}`;
    if (!this.cache.has(key)) this.cache.set(key, this.#find(path.resolve(dir), packages));
    return this.cache.get(key);
  }

  #find(start, packages) {
    // A peer range says what a package tolerates, not what this checkout runs, so it comes last.
    return this.#findIn(start, packages, ['dependencies', 'devDependencies', 'optionalDependencies']) ?? this.#findIn(start, packages, ['peerDependencies']);
  }

  #findIn(start, packages, fields) {
    for (const dir of this.#upwards(start)) {
      const manifest = readJson(path.join(dir, 'package.json'));
      if (!manifest) continue;
      for (const name of packages) {
        if (manifest.name === name && manifest.version) return { version: manifest.version, from: `package.json of ${name} itself` };
        const range = fields.map((f) => manifest[f]?.[name]).find(Boolean);
        if (!range) continue;
        const locked = this.#locked(dir, name, range);
        if (locked) return locked;
        for (const up of this.#upwards(dir)) {
          const installed = readJson(path.join(up, 'node_modules', name, 'package.json'))?.version;
          if (installed) return { version: installed, from: 'node_modules' };
        }
        const floor = rangeFloor(range);
        if (floor) return { version: floor, from: `package.json "${range}", no lockfile` };
      }
    }
    return null;
  }

  *#upwards(dir) {
    for (let d = dir; ; d = path.dirname(d)) {
      yield d;
      if (d === this.root || d === path.dirname(d)) return;
    }
  }

  #locked(dir, name, range) {
    const floor = rangeFloor(range);
    for (const up of this.#upwards(dir)) {
      const inside = path.relative(up, dir).split(path.sep).join('/');
      for (const [file, read] of Object.entries(LOCKFILES)) {
        const text = readText(path.join(up, file));
        const version = text && read(text, name, range, inside);
        // A forgotten lockfile that contradicts package.json is not what gets installed.
        if (version && !(floor && compareVersions(version, floor) < 0)) return { version, from: file };
      }
    }
    return null;
  }
}

const readText = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

function readJson(file) {
  const text = readText(file);
  if (!text) return null;
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const only = (values) => (new Set(values).size === 1 ? values[0] : null);

const LOCKFILES = {
  'package-lock.json': readNpm,
  'npm-shrinkwrap.json': readNpm,
  'pnpm-lock.yaml': readPnpm,
  'yarn.lock': readYarn,
  'bun.lock': readBun,
};

export function readNpm(text, name, _range, inside) {
  let lock;
  try {
    lock = JSON.parse(text);
  } catch {
    return null;
  }
  const nested = inside && lock.packages?.[`${inside}/node_modules/${name}`]?.version;
  return nested || lock.packages?.[`node_modules/${name}`]?.version || lock.dependencies?.[name]?.version || null;
}

export function readYarn(text, name, range) {
  const blocks = text.split(/\n(?=\S)/).filter((b) => new RegExp(`^"?${escape(name)}@|, ?"?${escape(name)}@`).test(b.trimStart()));
  const versionOf = (b) => /^\s+"?version"?:?\s+"?([^"\s]+)"?/m.exec(b)?.[1];
  const exact = blocks.find((b) => {
    const header = b.trimStart().split('\n')[0];
    return header.includes(`${name}@${range}`) || header.includes(`${name}@npm:${range}`);
  });
  return (exact && versionOf(exact)) ?? only(blocks.map(versionOf).filter(Boolean));
}

export function readPnpm(text, name, _range, inside) {
  const lines = text.split(/\r?\n/);
  const clean = (v) => /^(?:npm:)?(?:.*@)?(\d+\.\d+\.\d+[^\s('"_]*)/.exec(v.replace(/^['"]|['"]$/g, ''))?.[1] ?? null;
  const unquote = (s) => s.replace(/^['"]|['"]$/g, '');
  const start = lines.indexOf('importers:');
  if (start >= 0) {
    let current = null;
    for (let i = start + 1; i < lines.length && !/^\S/.test(lines[i]); i++) {
      const importer = /^ {2}(\S.*):\s*$/.exec(lines[i]);
      if (importer) current = unquote(importer[1]);
      const dep = current === (inside || '.') && /^ {6}(\S+):\s*(.*)$/.exec(lines[i]);
      if (!dep || unquote(dep[1]) !== name) continue;
      if (dep[2]) return clean(dep[2]);
      for (let j = i + 1; /^ {8}/.test(lines[j] ?? ''); j++) {
        const v = /^ {8}version:\s*(.+)$/.exec(lines[j]);
        if (v) return clean(v[1]);
      }
    }
  }
  const key = new RegExp(`^ {2}['"]?/?${escape(name)}[@/](\\d+\\.\\d+\\.\\d+[^\\s:'"(_]*)`);
  const direct = lines.map((l) => /^ {2}(\S+): (\d+\.\d+\.\d+\S*)$/.exec(l)).find((m) => m && unquote(m[1]) === name)?.[2];
  return direct ?? only(lines.map((l) => key.exec(l)?.[1]).filter(Boolean));
}

export function readBun(text, name) {
  return new RegExp(`^\\s*"${escape(name)}":\\s*\\["(?:[^"]*)@(\\d+\\.\\d+\\.\\d+[^"]*)"`, 'm').exec(text)?.[1] ?? null;
}
