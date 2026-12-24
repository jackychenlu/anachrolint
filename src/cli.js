import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { changedLines, listFiles } from './files.js';
import { checkFiles } from './index.js';
import { loadNames } from './names.js';
import { loadPacks } from './packs.js';
import { parseVersion, versionLabel } from './version.js';

const HELP = `anachrolint: finds API calls that do not belong to the library version you are pinned to

Usage: anachrolint [files or folders] [options]

  --diff [ref]       only report lines added since ref (default HEAD), plus untracked files
  --lib name@version check against this version instead of the one in the lockfile
  --json             machine-readable output
  --strict           warnings also fail the run
  --rules            list every rule with the versions it applies to
  --pack file        add your own rule pack (can be repeated)
  -h, --help         show this text
  -v, --version      show the version of anachrolint

Exit code: 0 nothing broken, 1 problems found, 2 something could not be checked.`;

const OPTIONS = {
  diff: { type: 'boolean' },
  lib: { type: 'string', multiple: true },
  json: { type: 'boolean' },
  strict: { type: 'boolean' },
  rules: { type: 'boolean' },
  pack: { type: 'string', multiple: true },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
};

class UsageError extends Error {}

/** `--diff` takes an optional value, which parseArgs cannot express: `--diff=main` or plain `--diff`. */
function parseCommand(argv) {
  let ref = 'HEAD';
  const rest = argv.map((a) => {
    const m = /^--diff=(.+)$/.exec(a);
    if (m) ref = m[1];
    return m ? '--diff' : a;
  });
  try {
    const { values, positionals } = parseArgs({ args: rest, options: OPTIONS, allowPositionals: true });
    return { values, positionals, ref };
  } catch (error) {
    throw new UsageError(error.message);
  }
}

function pinnedVersions(specs = [], packs) {
  const versions = {};
  for (const spec of specs) {
    const [name, version] = spec.split('@');
    const pack = packs.find((p) => p.library === name);
    if (!pack) throw new UsageError(`Unknown library "${name}". Known: ${packs.map((p) => p.library).join(', ')}`);
    const revision = pack.revisionPrefix && /^r?(\d+)$/.exec(version ?? '');
    const full = revision ? `${pack.revisionPrefix}${revision[1]}.0` : version;
    if (!parseVersion(full)) throw new UsageError(`"${spec}" has no usable version, write for example ${name}@${pack.latestChecked}`);
    versions[name] = parseVersion(full).join('.');
  }
  return versions;
}

function describe(finding, pack) {
  const at = (v) => versionLabel(pack, v);
  const here = `this project uses ${at(finding.version)}`;
  switch (finding.stage) {
    case 'unknown':
      return `is not in any release of ${pack.library} ${finding.rule.endsWith('/unknown-file') ? 'at this path' : 'under this name'}, ${here}`;
    case 'missing':
      return `does not exist before ${at(finding.since)}, ${here}`;
    case 'removed':
      return `is gone since ${at(finding.since)}, ${here}`;
    case 'changed':
      return `means something else since ${at(finding.since)}, ${here}`;
    default:
      return `is deprecated since ${at(finding.since)}, ${here}`;
  }
}

function printText(report, packs, write) {
  const packOf = (library) => packs.find((p) => p.library === library);
  let file = null;
  for (const f of report.findings) {
    if (f.file !== file) write(`${file === null ? '' : '\n'}${(file = f.file)}`);
    const unsure = f.confidence === 'likely' ? f.stage === 'unknown' ? ' (likely, unless another script adds it)' : ' (likely, the object type could not be worked out)' : '';
    write(`  ${f.line}:${f.column}  ${f.level}  ${f.code} ${describe(f, packOf(f.library))}${unsure}`);
    write(`      fix: ${f.fix}`);
    write(`      ${f.rule}  ${f.source}`);
  }
  if (report.findings.length) write('');
  for (const v of report.versions) write(`Checked ${v.files} file${v.files === 1 ? '' : 's'} against ${v.library} ${v.version} (${v.from})`);
  const newest = report.versions.filter((v) => isNewer(v.version, packOf(v.library).latestChecked));
  for (const v of newest) write(`Note: the ${v.library} rules were last reviewed for ${packOf(v.library).latestChecked}, newer changes are not covered.`);
  for (const u of report.unversioned) write(`Not checked: ${u.file} uses ${u.library} but no version was found. Pass --lib ${u.library}@<version>.`);
  for (const u of report.unsupported) write(`Not checked: ${u.file} uses ${u.library} ${u.version}, the rules start at ${packOf(u.library).oldest}.`);
  for (const u of report.unreadable) write(`Not checked: ${u.file} could not be parsed (${u.message})`);
  if (report.generated.length) write(`Skipped ${report.generated.length} generated bundle${report.generated.length === 1 ? '' : 's'}.`);
  const errors = report.findings.filter((f) => f.level === 'error').length;
  const warnings = report.findings.length - errors;
  if (!report.versions.length && !report.unversioned.length && !report.unsupported.length) write('No files that use a supported library were found.');
  else write(`${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'}`);
}

function isNewer(a, b) {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  return x[0] > y[0] || (x[0] === y[0] && x[1] > y[1]);
}

function printRules(packs, write) {
  for (const pack of packs) {
    for (const r of pack.rules) {
      const spans = ['added', 'changed', 'deprecated', 'removed'].filter((k) => r[k]).map((k) => `${k} ${versionLabel(pack, r[k])}`);
      write(`${pack.library}/${r.id}  [${spans.join(', ')}]  ${r.title}`);
    }
    const names = loadNames(pack.library);
    if (!names) continue;
    const until = `from ${versionLabel(pack, names.releases[0])} to ${versionLabel(pack, names.releases.at(-1))}`;
    write(`${pack.library}/unknown-name  A name that this version does not have, checked against ${[...names.modules.values()].reduce((n, m) => n + m.size - 1, 0)} names in ${names.releases.length} releases ${until}`);
    if (names.modules.size > 1) write(`${pack.library}/unknown-file  An add-on file that this version does not have`);
  }
}

/** Runs the command line and returns the exit code. */
export function run(argv, { write = console.log, writeError = console.error, cwd = process.cwd() } = {}) {
  try {
    const { values, positionals, ref } = parseCommand(argv);
    if (values.help) return write(HELP), 0;
    if (values.version) return write(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version), 0;
    const packs = loadPacks((values.pack ?? []).map((p) => path.resolve(cwd, p)));
    for (const p of packs) if (p.language !== 'javascript') throw new UsageError(`The ${p.library} rules are for ${p.language}, and there is no scanner for that yet.`);
    if (values.rules) return printRules(packs, write), 0;

    const targets = positionals.length ? positionals : ['.'];
    for (const t of targets) if (!fs.existsSync(path.resolve(cwd, t))) throw new UsageError(`No such file or folder: ${t}`);
    const files = listFiles(targets.map((t) => path.resolve(cwd, t)));
    let changed = null;
    if (values.diff) {
      try {
        changed = changedLines(cwd, ref);
      } catch {
        throw new UsageError(`Cannot compare with "${ref}". --diff needs a git repository and an existing commit.`);
      }
    }
    const report = checkFiles(files, { root: path.parse(path.resolve(cwd)).root, packs, versions: pinnedVersions(values.lib, packs) });
    if (changed) {
      const touched = (file, line) => changed.has(file) && (changed.get(file) === null || changed.get(file).has(line));
      report.findings = report.findings.filter((f) => touched(f.file, f.line));
      report.unversioned = report.unversioned.filter((u) => changed.has(u.file));
      report.unsupported = report.unsupported.filter((u) => changed.has(u.file));
      report.unreadable = report.unreadable.filter((u) => changed.has(u.file));
    }
    for (const group of [report.findings, report.unversioned, report.unsupported, report.unreadable, report.generated]) for (const item of group) item.file = path.relative(cwd, item.file) || item.file;
    report.findings.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || a.column - b.column));

    if (values.json) write(JSON.stringify(report, null, 2));
    else printText(report, packs, write);

    if (report.findings.some((f) => f.level === 'error' || values.strict)) return 1;
    return report.unversioned.length || report.unsupported.length || report.unreadable.length ? 2 : 0;
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    writeError(`anachrolint: ${error.message}`);
    return 2;
  }
}
