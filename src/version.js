/** Small version helpers. Only plain `major.minor.patch` ordering is needed here. */

/** @returns {[number, number, number] | null} */
export function parseVersion(text) {
  const m = /^\s*[v=]?(\d+)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?/.exec(String(text ?? ''));
  if (!m) return null;
  const n = (s) => (s === undefined || s === 'x' || s === '*' ? 0 : Number(s));
  return [n(m[1]), n(m[2]), n(m[3])];
}

/** Prereleases sort with their release: 4.0.0-rc.7 already has the 4.0.0 API. */
export function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) throw new Error(`Not a version: ${!x ? a : b}`);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/**
 * Lowest version a package.json range allows, for projects with no lockfile.
 * Returns null for ranges that say nothing useful (`*`, `latest`, a git URL).
 */
export function rangeFloor(range) {
  let text = String(range ?? '').trim();
  const alias = /^npm:(?:@[^/]+\/)?[^@]+@(.+)$/.exec(text);
  if (alias) text = alias[1];
  const floors = text
    .split('||')
    .map((part) => /^\s*(?:\^|~|>=|=|v)?\s*(\d+(?:\.[\dx*]+){0,2})/.exec(part)?.[1])
    .filter(Boolean)
    .map((v) => parseVersion(v).join('.'));
  if (!floors.length || floors.length !== text.split('||').length) return null;
  // Several alternatives: installers pick the newest one.
  return floors.sort(compareVersions).at(-1);
}

/** `0.160.1` -> `r160` for three.js, `3.90.0` stays as it is for most libraries. */
export function versionLabel(pack, version) {
  const v = parseVersion(version);
  if (!v) return String(version);
  const style = pack.versionLabel ?? '{major}.{minor}.{patch}';
  return style.replace('{major}', v[0]).replace('{minor}', v[1]).replace('{patch}', v[2]);
}
