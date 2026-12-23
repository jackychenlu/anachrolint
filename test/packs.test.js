import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkFacts, loadPacks, stageAt } from '../src/index.js';
import { scanText } from '../src/index.js';
import { compareVersions } from '../src/version.js';

const packs = loadPacks();

for (const pack of packs) {
  test(`${pack.library}: rules are complete`, () => {
    const ids = new Set();
    for (const rule of pack.rules) {
      assert.match(rule.id, /^[a-z0-9-]+$/);
      assert.ok(!ids.has(rule.id), `duplicate id ${rule.id}`);
      ids.add(rule.id);
      const stages = ['added', 'changed', 'deprecated', 'removed'].filter((k) => rule[k]);
      assert.ok(stages.length, `${rule.id} has no version`);
      for (let i = 1; i < stages.length; i++) assert.ok(compareVersions(rule[stages[i - 1]], rule[stages[i]]) < 0, `${rule.id} versions are out of order`);
      assert.ok(rule.sources.length && rule.sources.every((s) => /^https:\/\/github\.com\/(mrdoob\/three\.js|phaserjs\/phaser)\//.test(s.url)), `${rule.id} needs an official source`);
      if (rule.added) assert.ok(rule.before, `${rule.id} must say what to use before ${rule.added}`);
      assert.ok(rule.tests.hit.length && rule.tests.miss.length, `${rule.id} needs a test that hits and one that does not`);
    }
  });

  for (const rule of pack.rules) {
    const run = ({ version, code, file = 'case.jsx' }) => checkFacts(pack, version, scanText(file, code, pack).facts).filter((f) => f.rule === `${pack.library}/${rule.id}`);
    rule.tests.hit.forEach((c, i) =>
      test(`${pack.library}/${rule.id} hit ${i + 1} (${c.version})`, () => {
        const found = run(c);
        assert.ok(found.length, `expected a finding in:\n${c.code}`);
        assert.equal(found[0].stage, stageAt(rule, c.version));
      }),
    );
    rule.tests.miss.forEach((c, i) => test(`${pack.library}/${rule.id} miss ${i + 1} (${c.version})`, () => assert.deepEqual(run(c), [])));
  }
}
