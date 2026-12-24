// Checks the version numbers in the rule packs against the packages on npm.
// For every rule it downloads the release just before and just after each
// boundary and looks for the API itself. Documentation is sometimes a few
// versions off, the shipped files are not.
//
//   node scripts/verify-packs.mjs [library] [rule-id]
import fs from 'node:fs';
import path from 'node:path';
import { loadPacks } from '../src/index.js';
import { compareVersions } from '../src/version.js';
import { download, releases } from './packages.mjs';

const [onlyLibrary, onlyRule] = process.argv.slice(2);

/** Names exported by the main ES module, for rules that match a plain symbol. */
function exportsOf(dir) {
  const text = fs.readFileSync(path.join(dir, 'build/three.module.js'), 'utf8');
  const names = new Set([...text.matchAll(/^export (?:class|function|const|let|var) (\w+)/gm)].map((m) => m[1]));
  for (const [, block] of text.matchAll(/export\s*\{([^}]*)\}/g)) for (const part of block.split(',')) names.add(part.trim().split(/\s+as\s+/).pop());
  return names;
}

/** With no evidence entry, all the symbols of the rule have to be exported, or none. */
function has(dir, evidence, rule) {
  if (!evidence) {
    const names = exportsOf(dir);
    const states = new Set(rule.match.flatMap((m) => m.symbol ?? []).map((s) => names.has(s)));
    return states.size === 1 ? [...states][0] : null;
  }
  const file = path.join(dir, evidence.file);
  if (!fs.existsSync(file)) return false;
  return !evidence.text || new RegExp(evidence.text).test(fs.readFileSync(file, 'utf8'));
}

async function verifyRule(pack, rule, all) {
  const lines = [];
  const name = pack.packages[0];
  const around = (boundary) => [all.filter((v) => compareVersions(v, boundary) < 0).at(-1), all.find((v) => compareVersions(v, boundary) >= 0)];
  const steps = [
    ['added', rule.evidence?.exists, false, true],
    ['removed', rule.evidence?.exists, true, false],
    ['deprecated', rule.evidence?.deprecated, false, true],
    ['changed', rule.evidence?.changed, false, true],
  ];
  for (const [stage, evidence, wantBefore, wantAfter] of steps) {
    if (!rule[stage]) continue;
    if (!evidence && (stage === 'deprecated' || stage === 'changed')) {
      lines.push({ stage, result: 'documentation only' });
      continue;
    }
    const [before, after] = around(rule[stage]);
    const [a, b] = await Promise.all([download(name, before), download(name, after)]);
    const ok = has(a, evidence, rule) === wantBefore && has(b, evidence, rule) === wantAfter;
    lines.push({ stage, result: ok ? 'confirmed' : 'WRONG', before, after });
  }
  return lines;
}

let wrong = 0;
const totals = {};
for (const pack of loadPacks().filter((p) => !onlyLibrary || p.library === onlyLibrary)) {
  const all = await releases(pack.packages[0]);
  const queue = pack.rules.filter((r) => !onlyRule || r.id === onlyRule);
  const results = new Map();
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let rule; (rule = queue.shift()); ) results.set(rule.id, await verifyRule(pack, rule, all));
    }),
  );
  for (const rule of pack.rules) {
    for (const r of results.get(rule.id) ?? []) {
      totals[r.result] = (totals[r.result] ?? 0) + 1;
      if (r.result === 'WRONG') wrong++;
      console.log(`${r.result.padEnd(18)} ${pack.library}/${rule.id} ${r.stage} ${rule[r.stage]}${r.before ? ` (looked at ${r.before} and ${r.after})` : ''}`);
    }
  }
}
console.log(Object.entries(totals).map(([k, n]) => `${n} ${k}`).join(', '));
process.exitCode = wrong ? 1 : 0;
