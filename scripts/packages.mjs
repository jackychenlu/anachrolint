// Downloads and unpacks releases from npm. Shared by the scripts that compare
// the rule packs with what the packages really contain.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { compareVersions } from '../src/version.js';

const exec = promisify(execFile);
const CACHE = path.resolve('.cache/packages');

/** All ordinary releases of a package, oldest first. */
export async function releases(name) {
  const res = await fetch(`https://registry.npmjs.org/${name}`, { headers: { accept: 'application/vnd.npm.install-v1+json' } });
  if (!res.ok) throw new Error(`npm answered ${res.status} for ${name}`);
  return Object.keys((await res.json()).versions).filter((v) => /^\d+\.\d+\.\d+$/.test(v)).sort(compareVersions);
}

const downloads = new Map();
/** Unpacks one release into the cache and returns its folder. */
export function download(name, version) {
  const key = `${name}@${version}`;
  if (!downloads.has(key)) downloads.set(key, fetchPackage(name, version));
  return downloads.get(key);
}

async function fetchPackage(name, version) {
  const dir = path.join(CACHE, name, version);
  if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
  fs.mkdirSync(dir, { recursive: true });
  const res = await fetch(`https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`);
  if (!res.ok) throw new Error(`npm answered ${res.status} for ${name}@${version}`);
  const file = `${dir}.tgz`;
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  await exec('tar', ['xzf', file, '-C', dir, '--strip-components=1']);
  fs.rmSync(file);
  return dir;
}
