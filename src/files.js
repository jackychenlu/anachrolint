import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { isSupported } from './extract.js';

const SKIP_DIRS = new Set(['node_modules', 'bower_components', 'dist', 'build', 'out', 'coverage', 'vendor', 'third_party', '.git', '.next', '.nuxt', '.svelte-kit', '.cache']);
const MAX_BYTES = 1_000_000;
/** Copies of the libraries themselves, checked in next to the code that uses them. */
const LIBRARY_COPY = /^(three|phaser)([.-](module|core|webgpu|tsl|min|esm|cjs|arcade-physics|custom|\d[\w.]*))*\.(js|mjs|cjs)$/i;

const wanted = (rel) => {
  const parts = rel.split(path.sep);
  const base = parts.at(-1);
  return isSupported(base) && !/\.min\.[mc]?js$/.test(base) && !/\.d\.[mc]?ts$/.test(base) && !LIBRARY_COPY.test(base) && !parts.slice(0, -1).some((p) => SKIP_DIRS.has(p));
};

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });
}

function walk(dir, base, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full, base, out);
    } else if (entry.isFile() && wanted(path.relative(base, full))) out.push(full);
  }
  return out;
}

/** Files named directly are always checked; folders are filtered (and follow .gitignore inside a git repository). */
export function listFiles(targets) {
  const out = new Set();
  for (const target of targets) {
    const stat = fs.statSync(target);
    if (stat.isFile()) {
      out.add(target);
      continue;
    }
    let found;
    try {
      found = git(target, ['ls-files', '-co', '--exclude-standard', '-z'])
        .split('\0')
        .filter((f) => f && wanted(f))
        .map((f) => path.join(target, f))
        .filter((f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile());
    } catch {
      found = walk(target, target, []);
    }
    for (const f of found) if (fs.statSync(f).size <= MAX_BYTES) out.add(f);
  }
  return [...out].sort();
}

/**
 * Lines added since `ref`, per absolute file path. `null` means the whole file is new.
 * @returns {Map<string, Set<number> | null>}
 */
export function changedLines(cwd, ref) {
  const top = git(cwd, ['rev-parse', '--show-toplevel']).trim();
  git(top, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`]);
  const changed = new Map();
  let current = null;
  const diff = git(top, ['-c', 'core.quotePath=false', 'diff', '-U0', '--no-color', '--no-ext-diff', '--no-prefix', '--relative', ref, '--']);
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) {
      const name = line.slice(4).replace(/\t$/, '');
      current = name === '/dev/null' ? null : new Set();
      if (current) changed.set(path.join(top, name), current);
      continue;
    }
    const hunk = current && /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk) for (let i = 0; i < Number(hunk[2] ?? 1); i++) current.add(Number(hunk[1]) + i);
  }
  for (const f of git(top, ['ls-files', '-o', '--exclude-standard', '-z']).split('\0').filter(Boolean)) changed.set(path.join(top, f), null);
  return changed;
}
