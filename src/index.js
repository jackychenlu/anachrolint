import fs from 'node:fs';
import path from 'node:path';
import { extract, isSupported } from './extract.js';
import { checkFacts } from './match.js';
import { checkNames } from './names.js';
import { isCore, loadPacks, resolveModule } from './packs.js';
import { ProjectVersions } from './project.js';
import { parseSource, scanScript } from './scan-js.js';
import { compareVersions, parseVersion } from './version.js';

export { loadPacks, preparePack } from './packs.js';
export { checkFacts, stageAt } from './match.js';
export { checkNames, loadNames } from './names.js';
export { isSupported } from './extract.js';

const IGNORE = /anachrolint-ignore(-next-line|-file)?(?:[ \t]+([\w/, -]+))?/;

function ignoresIn(text) {
  const lines = new Map();
  let file = null;
  text.split('\n').forEach((line, i) => {
    const m = IGNORE.exec(line);
    if (!m) return;
    const rules = (m[2] ?? '').split(/[\s,]+/).filter((r) => r.includes('/'));
    if (m[1] === '-file') file = [...(file ?? []), ...(rules.length ? rules : ['*'])];
    else lines.set(i + 1 + (m[1] ? 1 : 0), rules.length ? rules : ['*']);
  });
  const covers = (rules, id) => Boolean(rules && (rules.includes('*') || rules.includes(id)));
  return (finding) => covers(file, finding.rule) || covers(lines.get(finding.line), finding.rule);
}

/** Collects the facts of one file for one pack. Throws when the code cannot be parsed. */
export function scanText(file, text, pack, parts = extract(file, text)) {
  const facts = [];
  /** Version named by the file -> whether it belongs to the library itself or only to an add-on. */
  const versions = new Map();
  let usesLibrary = false;
  const note = (found, reference) => {
    const version = normalizeVersion(pack, found.version ?? (isCore(found.path) ? vendoredVersion(pack, file, reference) : null));
    if (version) versions.set(version, versions.get(version) || isCore(found.path));
    return found.version && version;
  };

  const shader = (value, line) =>
    value.split('\n').forEach((v, i) => facts.push({ kind: 'text', value: v, line: line + i, column: Math.max(0, v.search(/\S/)), text: v.trim().slice(0, 80), guarded: false }));
  if (parts.shader !== null) shader(parts.shader, 1);

  for (const target of Object.values(parts.importMap)) {
    const found = typeof target === 'string' && resolveModule(pack, target);
    if (!found) continue;
    usesLibrary = true;
    note(found, target);
  }
  for (const { src, line, column } of parts.srcs) {
    const found = resolveModule(pack, src);
    if (!found) continue;
    usesLibrary = true;
    const version = note(found, src);
    facts.push({ kind: 'module', path: found.path, version, line, column, text: src, guarded: false });
  }
  for (const part of parts.scripts) {
    if (part.shaderText !== undefined) {
      shader(part.shaderText, part.line);
      continue;
    }
    part.program ??= parseSource(part.code, part);
    const scan = scanScript(part.code, part, pack, part.program);
    usesLibrary ||= scan.usesLibrary;
    scan.versions.forEach((core, v) => versions.set(v, versions.get(v) || core));
    for (const f of scan.facts) facts.push({ ...f, line: f.line + part.line - 1, column: f.line === 1 ? f.column + part.column : f.column });
  }
  // Without the library in sight a method name proves nothing, but shader text still does.
  const main = [...versions].filter(([, core]) => core).map(([v]) => v);
  return { facts: usesLibrary ? facts : facts.filter((f) => f.kind === 'text'), versions: main.length ? main : [...versions.keys()], usesLibrary };
}

/** Cheap test that saves parsing files which cannot matter for a pack. */
function mayMatter(pack, text) {
  return pack.mentionsRegex.test(text) || pack.rules.some((r) => r.match.some((m) => m.text && new RegExp(m.text).test(text)));
}

/** Bundler output contains the library itself and nobody edits it by hand. */
function looksGenerated(file, text) {
  if (!/\.[mc]?js$/i.test(file) || text.length < 5000) return false;
  const code = text.replace(/(["'`])[\w+/=,;:. -]{500,}\1/g, '');
  return code.length / code.split('\n').length > 300;
}

/** Reads the version out of a copy of the library that is checked in beside a page. */
function vendoredVersion(pack, file, reference) {
  if (!pack.versionInBuild || /^(?:[a-z]+:)?\/\//i.test(reference)) return null;
  const target = path.resolve(path.dirname(file), reference.replace(/^\//, './').replace(/[?#].*$/, ''));
  if (!fs.statSync(target, { throwIfNoEntry: false })?.isFile()) return null;
  const text = fs.readFileSync(target, 'utf8');
  const [, value] = new RegExp(pack.versionInBuild).exec(text) ?? [];
  if (!value) return null;
  // Minified builds export a short variable instead of the text itself.
  return /^['"]/.test(value) ? value.slice(1, -1) : (new RegExp(`\\b(?:const|let|var|,)\\s*${value.replace(/\$/g, '\\$')}\\s*=\\s*["']([\\d.]+)["']`).exec(text)?.[1] ?? null);
}

/** `128` in `r128` style CDN paths means 0.128.0 for libraries that count that way. */
function normalizeVersion(pack, version) {
  if (!version) return null;
  if (/^[rv]?\d+$/.test(version) && pack.revisionPrefix) return `${pack.revisionPrefix}${version.replace(/^[rv]/, '')}.0`;
  return parseVersion(version) ? version : null;
}

/**
 * Checks files on disk.
 * @param {string[]} files
 * @param {{root?: string, packs?: object[], versions?: Record<string, string>}} [options]
 */
export function checkFiles(files, { root = process.cwd(), packs = loadPacks(), versions = {} } = {}) {
  const project = new ProjectVersions(root);
  const report = { findings: [], versions: [], unversioned: [], unsupported: [], unreadable: [], generated: [] };
  const seenVersions = new Map();

  const texts = files.filter(isSupported).map((file) => ({ file, text: fs.readFileSync(file, 'utf8'), parts: null }));
  for (const entry of texts) if (looksGenerated(entry.file, entry.text)) report.generated.push({ file: entry.file });
  const attached = new Map(packs.map((pack) => [pack, attachedNames(pack, texts)]));
  const aliased = new Map(packs.map((pack) => [pack, pack.library === 'three' && texts.some((t) => WEBGPU_AS_THREE.test(t.text)) ? 'webgpu' : null]));
  const skipped = new Set(report.generated.map((g) => g.file));
  for (const pack of packs.filter((p) => p.language === 'javascript')) {
    const scans = [];
    for (const entry of texts) {
      const { file, text } = entry;
      if (skipped.has(file) || !mayMatter(pack, text)) continue;
      try {
        entry.parts ??= extract(file, text);
        const scan = scanText(file, text, pack, entry.parts);
        if (scan.usesLibrary || scan.facts.some((f) => f.kind === 'text')) scans.push({ file, text, ...scan });
      } catch (error) {
        if (!report.unreadable.some((u) => u.file === file)) report.unreadable.push({ file, message: error.message });
      }
    }
    // A page that loads the library from a CDN also decides the version for the scripts beside it.
    const pages = scans
      .filter((s) => /\.html?$/i.test(s.file) && s.usesLibrary)
      .map((s) => ({ dir: path.dirname(path.resolve(s.file)), version: s.versions.length === 1 ? s.versions[0] : null }));

    for (const scan of scans) {
      const dir = path.dirname(path.resolve(scan.file));
      let found = null;
      if (versions[pack.library]) found = { version: versions[pack.library], from: '--lib' };
      else if (scan.versions.length === 1) found = { version: scan.versions[0], from: 'the page itself' };
      else found = project.resolve(dir, pack.packages) ?? nearestPage(pages, dir);

      if (!found?.version) {
        if (scan.usesLibrary) report.unversioned.push({ file: scan.file, library: pack.library });
        continue;
      }
      if (pack.oldest && compareVersions(found.version, pack.oldest) < 0) {
        if (scan.usesLibrary) report.unsupported.push({ file: scan.file, library: pack.library, version: found.version });
        continue;
      }
      if (scan.usesLibrary) {
        const key = `${pack.library}@${found.version} ${found.from}`;
        const entry = seenVersions.get(key) ?? { library: pack.library, version: found.version, from: found.from, files: 0 };
        entry.files++;
        seenVersions.set(key, entry);
      }
      const ignored = ignoresIn(scan.text);
      const byRule = checkFacts(pack, found.version, scan.facts);
      const byName = checkNames(pack, found.version, scan.facts, { found: byRule, attached: attached.get(pack), aliased: aliased.get(pack), ownPaths: /page/.test(found.from) });
      for (const finding of [...byRule, ...byName]) {
        if (!ignored(finding)) report.findings.push({ file: scan.file, library: pack.library, ...finding });
      }
    }
  }
  report.versions = [...seenVersions.values()];
  return report;
}

/** `"three": ".../three.webgpu.js"` in an import map, or `three: 'three/webgpu'` in the settings of a bundler. */
const WEBGPU_AS_THREE = /\bthree\$?["'`]?\s*[:,]\s*[^\n]{0,120}?\bthree[./]webgpu\b/;

/** Names that any script in the project adds to the library, as in `THREE.OrbitControls = ...`. */
function attachedNames(pack, texts) {
  const names = new Set();
  if (!pack.globals.length) return names;
  const adds = new RegExp(`\\b(?:${pack.globals.join('|')})(?:\\.(\\w+)|\\[\\s*['"](\\w+)['"]\\s*\\])(?:\\.\\w+)*\\s*=(?!=)`, 'g');
  for (const { text } of texts) for (const [, a, b] of text.matchAll(adds)) names.add(a ?? b);
  return names;
}

function nearestPage(pages, dir) {
  for (let d = dir; ; d = path.dirname(d)) {
    const here = new Set(pages.filter((p) => p.dir === d).map((p) => p.version));
    if (here.size === 1) {
      const [version] = here;
      return version && { version, from: 'HTML page' };
    }
    if (here.size > 1 || d === path.dirname(d)) return null;
  }
}
