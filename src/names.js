import fs from 'node:fs';
import { compareVersions, versionLabel } from './version.js';

/**
 * The rules know about changes that somebody wrote down. The name tables know
 * every name that a library ever exported, release by release, so they also
 * catch names that were never there at all.
 */

const FOLDER = new URL('../packs/names/', import.meta.url);
const tables = new Map();

/** @returns {object | null} the table of a library, or null when there is none */
export function loadNames(library) {
  if (!tables.has(library)) {
    const file = new URL(`${library}.json`, FOLDER);
    tables.set(library, fs.existsSync(file) ? prepareNames(JSON.parse(fs.readFileSync(file, 'utf8'))) : null);
  }
  return tables.get(library);
}

export function prepareNames({ library, releases, modules, scripts = '', scriptsUntil = 0 }) {
  const spans = (key) => key.split(',').map((part) => part.split('-').map((n, i) => (i && n === '' ? Infinity : Number(n))));
  const table = new Map();
  /** last part of a name -> every place that ever had it */
  const places = new Map();
  for (const [module, groups] of Object.entries(modules)) {
    const names = new Map();
    for (const [key, list] of Object.entries(groups)) {
      const when = spans(key);
      for (const item of list.split(' ')) {
        const isGroup = item.endsWith('.');
        const name = isGroup ? item.slice(0, -1) : item;
        const entry = names.get(name) ?? { spans: [], groups: [] };
        entry.spans.push(...when);
        if (isGroup) entry.groups.push(...when);
        names.set(name, entry);
        if (name === '*' || name === 'default') continue;
        const last = name.split('.').at(-1);
        if (!places.has(last)) places.set(last, []);
        places.get(last).push({ module, name, spans: entry.spans });
      }
    }
    for (const entry of names.values()) entry.spans.sort((a, b) => a[0] - b[0]);
    table.set(module, names);
  }
  return { library, releases, modules: table, places, scripts: new Set(scripts.split(' ')), scriptsUntil };
}

const PROMISE = new Set(['then', 'catch', 'finally']);

const inside = (spans, i) => spans.some(([from, to]) => i >= from && i < to);

/** Index of the newest release that is not newer than `version`, or -1. */
const releaseIndex = (releases, version) => releases.findLastIndex((r) => compareVersions(r, version) <= 0);

/** Where a name stands at one release: fine, gone, not there yet, or never part of it. */
function standing(entry, i) {
  if (!entry) return { stage: 'unknown' };
  if (inside(entry.spans, i)) return null;
  const before = entry.spans.findLast(([, to]) => to <= i);
  return before ? { stage: 'removed', at: before[1] } : { stage: 'missing', at: entry.spans[0][0] };
}

/** Small edit distance, for typing mistakes and names such as AxisHelper and AxesHelper. */
function distance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

function similar(names, wanted, i, prefix = '') {
  const last = wanted.toLowerCase();
  const limit = wanted.length > 7 ? 2 : wanted.length > 4 ? 1 : 0;
  let best = null;
  for (const [name, entry] of names) {
    if (name === '*' || name === 'default' || !name.startsWith(prefix) || !inside(entry.spans, i)) continue;
    const own = name.slice(prefix.length);
    if (own.includes('.')) continue;
    const d = distance(last, own.toLowerCase(), limit);
    if (d <= limit && (!best || d < best.d)) best = { d, name };
  }
  return best?.name ?? null;
}

/**
 * @param {object} pack
 * @param {string} version
 * @param {object[]} facts from the scanner
 * @param {{found?: object[], attached?: Set<string>, ownPaths?: boolean}} [context]
 *   found: findings of the rules, which know more and win.
 *   attached: names that scripts of the project add to the library.
 *   aliased: another entry point that the project loads under the main name.
 *   ownPaths: an import map decides what `three/addons/` means.
 */
export function checkNames(pack, version, facts, { found = [], attached = new Set(), ownPaths = false, aliased = null } = {}) {
  const table = loadNames(pack.library);
  if (!table) return [];
  const { releases, modules } = table;
  const label = (i) => versionLabel(pack, releases[i]);
  const findings = [];
  const taken = new Set(found.map((f) => `${f.line}:${f.column}`));

  /** Asks the same question for every release a version might stand for. */
  function judge(entry, v) {
    const i = releaseIndex(releases, v);
    if (i < 0) return null;
    const now = standing(entry, i);
    if (!now) return null;
    // The table ends somewhere. Later releases can add names, but they rarely bring one back.
    if (compareVersions(v, releases.at(-1)) > 0 && now.stage !== 'removed') return null;
    // A test build may be from before or after the release that it is named for.
    if (/-/.test(v) && !(i > 0 && standing(entry, i - 1))) return null;
    return { ...now, i };
  }

  const importPath = (module, i) => {
    if (module === '') return pack.packages[0];
    const jsm = /^examples\/jsm\/(.+)$/.exec(module);
    const short = pack.addons && compareVersions(releases[i], pack.addons) >= 0;
    return `${pack.packages[0]}/${jsm && short ? `addons/${jsm[1]}` : module}`;
  };

  /** Another place that has the name in the same release. */
  function elsewhere(name, module, i, stage) {
    const last = name.split('.').at(-1);
    const rank = (p) => (p.module === '' ? 0 : p.module === 'webgpu' ? 3 : p.module === 'tsl' ? 2 : /\/Addons\.js$/.test(p.module) ? 4 : 1) + p.name.split('.').length / 10;
    const homes = (table.places.get(last) ?? []).filter((p) => !(p.module === module && p.name === name) && inside(p.spans, i)).sort((a, b) => rank(a) - rank(b));
    if (!homes.length) return null;
    const [home] = homes;
    if (home.module === module) return stage === 'unknown' ? `Use ${pack.globals[0]}.${home.name}.` : null;
    return `Import ${home.name} from '${importPath(home.module, i)}'.`;
  }

  function advice(module, name, verdict) {
    const { stage, at, i } = verdict;
    const hint = (module === '' && pack.renamed?.[name]) || elsewhere(name, module, i, stage);
    if (hint) return hint;
    const prefix = name.includes('.') ? name.slice(0, name.lastIndexOf('.') + 1) : '';
    const close = stage !== 'missing' && name !== '*' && similar(modules.get(module), name.split('.').at(-1), i, prefix);
    const swap = close ? `Did you mean ${prefix && module === '' ? `${pack.globals[0]}.` : ''}${close}? ` : '';
    if (stage === 'removed') return `${swap}${label(at - 1)} was the last release with it.`;
    if (stage === 'missing') return `Upgrade to ${label(at)} or later, or write it without this.`;
    return close ? swap.trim() : `No release from ${label(0)} to ${label(releases.length - 1)} has it. Look it up in the documentation.`;
  }

  function report(fact, id, verdict, extra) {
    const place = `${fact.line}:${fact.column + 1}`;
    if (taken.has(place)) return;
    taken.add(place);
    findings.push({
      rule: `${pack.library}/${id}`,
      level: extra.sure ? 'error' : 'warning',
      stage: verdict.stage,
      confidence: extra.sure ? 'sure' : 'likely',
      line: fact.line,
      column: fact.column + 1,
      code: fact.text,
      version: extra.version,
      since: verdict.at === undefined ? null : releases[verdict.at],
      fix: extra.fix,
      source: verdict.at === undefined ? pack.docs : pack.releaseNotes.replace('{label}', label(verdict.at)),
    });
  }

  for (const fact of facts) {
    if (fact.guarded || fact.jsx || fact.type) continue;
    const v = fact.version ?? version;

    // Files in the project can be copies that somebody changed, or their own additions next to such copies.
    const ownFile = fact.kind === 'module' ? /^[./]/.test(fact.text) : fact.open && fact.module !== '';
    if (ownFile) continue;

    if (fact.kind === 'module') {
      const path = fact.path.replace(/[?#].*$/, '').replace(/(?<!\.\w{2,4})$/, '.js');
      if (!/^examples\/jsm\/(?!libs\/).+\.js$/.test(path)) continue;
      const verdict = judge(modules.get(path)?.get('*'), v);
      if (verdict) {
        const file = path.split('/').at(-1);
        const moved = [...modules].find(([m, names]) => m !== path && m.split('/').at(-1) === file && inside(names.get('*').spans, verdict.i));
        const same = file.replace(/\.js$/, '');
        const near = similar(new Map([...modules].map(([m, names]) => [m, names.get('*')])), file, verdict.i, path.slice(0, -file.length));
        const fix = moved ? `Import it from '${importPath(moved[0], verdict.i)}'.` : (table.places.has(same) && elsewhere(same, path, verdict.i)) || (near && `Did you mean '${importPath(near, verdict.i)}'?`) || advice(path, '*', verdict);
        report(fact, 'unknown-file', verdict, { sure: true, version: v, fix });
      } else if (!ownPaths && pack.addons && !fact.version && /^three\/addons\b/.test(fact.text) && compareVersions(v, pack.addons) < 0) {
        const at = releases.indexOf(pack.addons);
        report(fact, 'unknown-file', { stage: 'missing', at }, { sure: true, version: v, fix: `Write ${fact.text.replace('three/addons', 'three/examples/jsm')}.` });
      }
      continue;
    }

    if (fact.kind !== 'symbol') continue;
    const module = fact.module === '' ? '' : fact.module.replace(/(?<!\.js)$/, modules.has(fact.module) ? '' : '.js');
    const names = modules.get(module);
    const at = releaseIndex(releases, v);
    if (!names || at < 0 || !names.has('*') || !inside(names.get('*').spans, at)) continue;
    const steps = fact.path.split('.');
    if (steps.some((s) => s in Object.prototype) || attached.has(steps[0])) continue;
    // `import WebGL from '.../WebGL.js'` is what the file exports as default, not a list of its names.
    // `import('three').then(...)` is a promise.
    if (PROMISE.has(steps[0]) || steps[0] === 'default' || (module !== '' && fact.whole === 'default')) continue;

    for (let n = 1; n <= steps.length; n++) {
      const name = steps.slice(0, n).join('.');
      const entry = names.get(name);
      const verdict = judge(entry, v);
      if (verdict) {
        if (module === '' && aliased && inside(modules.get(aliased)?.get(name)?.spans ?? [], at)) break;
        const addOn = table.places.get(steps[0])?.some((p) => p.module.startsWith('examples/'));
        // Scripts on a page add their own names to THREE, so only names that were once built in count there.
        // A name that looks like a typing mistake is worth a warning all the same.
        if (fact.open && pack.extensible && (addOn || table.scripts.has(steps[0]) || (verdict.stage === 'unknown' && !similar(names, name, verdict.i)))) break;
        // A bundler can be told to use the page's global THREE for imports too, with everything the old scripts put on it.
        const fromScript = module === '' && verdict.stage === 'unknown' && steps.length === 1 && table.scripts.has(name) && inside([[0, table.scriptsUntil]], at);
        report(fact, 'unknown-name', verdict, { sure: (!fact.open || verdict.stage !== 'unknown') && !fromScript, version: v, fix: advice(module, name, verdict) });
        break;
      }
      if (!entry || !inside(entry.groups, at)) break;
    }
  }
  return findings;
}
