import { isA } from './packs.js';
import { compareVersions } from './version.js';

/**
 * Decides what a rule says about one library version.
 *
 *   added:      first version that has the API   -> "missing" before it
 *   changed:    same call, new meaning           -> "changed" from it on
 *   deprecated: still works, on its way out      -> "deprecated" from it on
 *   removed:    first version without the API    -> "removed" from it on
 */
export function stageAt(rule, version) {
  // An early test build of the very release that made the change may be from before or after it.
  const early = /-(alpha|beta|dev)/.test(version);
  const reached = (v) => v !== undefined && compareVersions(version, v) >= (early ? 1 : 0);
  if (rule.added !== undefined && compareVersions(version, rule.added) < 0) return 'missing';
  if (reached(rule.removed)) return 'removed';
  if (reached(rule.changed)) return 'changed';
  if (reached(rule.deprecated)) return 'deprecated';
  return null;
}

const list = (value) => (Array.isArray(value) ? value : value === undefined ? [] : [value]);

const pathMatches = (path, wanted) => path === wanted || path.startsWith(`${wanted}.`);

function moduleMatches(path, wanted) {
  const strip = (p) => p.replace(/\.(m?js|ts)$/, '');
  return wanted.endsWith('*') ? path.startsWith(wanted.slice(0, -1)) : strip(path) === strip(wanted);
}

function argumentMatches(pack, arg, want) {
  if (!arg) return Boolean(want.absent);
  if (want.absent) return false;
  if (want.kind && !list(want.kind).includes(arg.kind)) return false;
  if (want.matches && !(arg.value !== undefined && new RegExp(want.matches).test(arg.value))) return false;
  if (want.type && !(arg.type && isA(pack, arg.type, want.type))) return false;
  return true;
}

/** @returns {'sure' | 'likely' | null} */
export function matchFact(pack, matcher, fact) {
  if (matcher.module !== undefined && matcher.symbol === undefined) {
    return fact.kind === 'module' && list(matcher.module).some((m) => moduleMatches(fact.path, m)) ? 'sure' : null;
  }
  if (matcher.symbol !== undefined) {
    if (fact.kind !== 'symbol' || (fact.jsx && matcher.jsx === false)) return null;
    if (!list(matcher.module ?? '').some((m) => (m === '' ? fact.module === '' : moduleMatches(fact.module, m)))) return null;
    return list(matcher.symbol).some((s) => pathMatches(fact.path, s)) ? 'sure' : null;
  }
  if (matcher.member !== undefined) {
    if (fact.kind !== 'member' || !list(matcher.member).includes(fact.name)) return null;
    if (matcher.args && !(fact.args && matcher.args.every((a) => argumentMatches(pack, fact.args[a.index], a)))) return null;
    if (matcher.called && !fact.args) return null;
    if (matcher.written && !fact.write) return null;
    if (!fact.owner) return matcher.loose ? 'likely' : null;
    return list(matcher.on).some((t) => isA(pack, fact.owner, t)) ? (fact.sure ? 'sure' : 'likely') : null;
  }
  if (matcher.option !== undefined) {
    if (fact.kind !== 'option' || !list(matcher.option).includes(fact.key)) return null;
    const [type, method] = fact.owner.split('#');
    const owned = list(matcher.of).some((o) => {
      const [wantType, wantMethod] = o.split('#');
      return method === wantMethod && isA(pack, type, wantType);
    });
    return owned ? (fact.sure ? 'sure' : 'likely') : null;
  }
  if (matcher.text !== undefined) {
    return fact.kind === 'text' && new RegExp(matcher.text).test(fact.value) ? 'sure' : null;
  }
  throw new Error(`Unknown matcher: ${JSON.stringify(matcher)}`);
}

/** Runs every rule of a pack over the facts of one file that is built against `version`. */
export function checkFacts(pack, version, facts) {
  const findings = [];
  const ownVersions = [...new Set(facts.map((f) => f.version).filter(Boolean))];
  for (const rule of pack.rules) {
    // A URL such as unpkg.com/three@0.138.0/... is pinned by itself, whatever the rest of the project uses.
    if (![version, ...ownVersions].some((v) => stageAt(rule, v))) continue;
    if (rule.unless?.some((m) => facts.some((f) => matchFact(pack, m, f)))) continue;
    const id = `${pack.library}/${rule.id}`;
    for (const fact of facts) {
      const stage = fact.guarded ? null : stageAt(rule, fact.version ?? version);
      if (!stage) continue;
      let confidence = null;
      for (const m of rule.match) {
        confidence = matchFact(pack, m, fact);
        if (confidence) break;
      }
      if (!confidence) continue;
      // One line often trips the same rule twice, as in add.particles('a').createEmitter(). Once is enough.
      if (findings.some((f) => f.rule === id && f.line === fact.line)) continue;
      const breaks = stage === 'removed' || stage === 'missing';
      findings.push({
        rule: id,
        level: breaks && confidence === 'sure' ? 'error' : 'warning',
        stage,
        confidence,
        line: fact.line,
        column: fact.column + 1,
        code: fact.text,
        version: fact.version ?? version,
        since: rule[stage === 'missing' ? 'added' : stage],
        fix: stage === 'missing' ? (rule.before ?? rule.fix) : rule.fix,
        source: rule.sources[0].url,
      });
    }
  }
  return findings.sort((a, b) => a.line - b.line || a.column - b.column);
}
