<div align="center">

<h1>anachrolint 🕰️</h1>

<p align="center">
  <img src="https://img.shields.io/badge/three.js-r90%20to%20r188-30363d?style=for-the-badge" alt="three.js: r90 to r188">
  <img src="https://img.shields.io/badge/phaser-3.0%20to%204.3-3b7dd8?style=for-the-badge" alt="phaser: 3.0 to 4.3">
  <img src="https://img.shields.io/badge/asks%20an%20AI-never-8a5a00?style=for-the-badge" alt="asks an AI: never">
  <img src="https://img.shields.io/badge/node-20%2B-339933?style=for-the-badge" alt="node: 20+">
  <img src="https://img.shields.io/badge/license-MIT-30363d?style=for-the-badge" alt="license: MIT">
</p>

<h3>English | <a href="README.zh-TW.md">繁體中文</a></h3>

Finds API calls that <b>do not belong to the version</b> of the library your project is pinned to.<br>
It covers three.js and Phaser so far.

<br>

![The example: calls that are gone since the version in use, and names that were never in the library, each with the fix](docs/run.png)

</div>

AI assistants mix up library versions. They write `renderer.outputEncoding` in a project on r170, or `outputColorSpace` on a page that loads r128. Both are ignored without any error, and the colors are simply wrong. anachrolint reads your lockfile first and then checks the code against that exact version.

Every finding also links to the official note about the change. The rules are fixed data, no AI model is asked and nothing leaves your computer.

## Features 🎯

- [x] **Both directions:** calls that are already gone, and calls that do not exist yet
- [x] **Names that never existed**, and where the real one is
- [x] **The fix**, with a link to the official note
- [x] **Your exact version**, from the lockfile, the page or `node_modules`
- [x] **Every exported name** of 156 releases of three.js and 65 of Phaser
- [x] **Only what you changed**, with `--diff`
- [x] **JavaScript, TypeScript, JSX, HTML, Vue, Svelte, Astro and shader files**

## Requirements 📦

| You need | For |
| :-- | :-- |
| Node 20 or newer | Everything |
| A project that uses three.js (r90 or later) or Phaser 3 or 4 | The check |
| git | Only for `--diff` |

## Quick start 🚀

In your project:

```
npx --allow-git=root github:jackychenlu/anachrolint
```

npm 12 refuses packages from GitHub without that flag, older versions ignore it. It is not on npm yet.

To see it find something, use the examples in this repository:

```
git clone https://github.com/jackychenlu/anachrolint.git
cd anachrolint
npm install
npm run example
```

### Let an assistant check its own work

Add this to `AGENTS.md` or `CLAUDE.md`:

```
After you edit three.js or Phaser code, run `npx --allow-git=root github:jackychenlu/anachrolint --diff` and fix what it reports.
```

`--diff` only reports lines that changed since the last commit, so old problems stay out of the way.

## Options 🎛️

| Option | What it does |
| :-- | :-- |
| `src index.html` | Check these files or folders instead of the current folder |
| `--diff`, `--diff=main` | Only lines added since the last commit, or since `main` |
| `--lib three@0.170.0` | Check against this version. Useful before an upgrade |
| `--strict` | Warnings fail the run too |
| `--json` | Output for other programs |
| `--rules` | List all rules and the versions they apply to |
| `--pack my.json` | Add your own rules |

The exit code is 0 when nothing is broken, 1 when there are errors, and 2 when something could not be checked, for example because no version was found.

An error means the call is gone or not there yet. A warning means it is deprecated, changed its meaning, or that anachrolint is not certain which object it is looking at. To silence a line, add `// anachrolint-ignore three/clock`, or `anachrolint-ignore-next-line` above it.

## How it works 🧭

```mermaid
flowchart LR
    P["Your project"] --> V["Which version?<br>page, lockfile, node_modules,<br>package.json"]
    P --> F["Read the code"]
    V --> C{"Compare"}
    F --> C
    N["Every exported name<br>of every release"] --> C
    R["59 rules for methods<br>and properties"] --> C
    C --> G["Gone"]
    C --> Y["Not there yet"]
    C --> X["Never existed"]
    C --> M["Means something else"]
```

## Where the version comes from 🔎

1. A CDN address or import map in the page, or the copy of the library next to it.
2. `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock` or `bun.lock`.
3. The copy in `node_modules`.
4. The lowest version that `package.json` allows.

It reads JavaScript, TypeScript, JSX, HTML, Vue, Svelte, Astro and shader files. Build output and minified files are skipped.

## Every name, release by release 📚

anachrolint carries a table of every name that three.js and Phaser export, for all 156 releases of three.js from r90 to r188 and all 65 of Phaser from 3.0 to 4.3. That covers `THREE.*`, the files and names in `three/addons`, `three/webgpu` and `three/tsl`, and the whole `Phaser.*` tree down to single key codes. When your code uses one that your version does not have, you learn when it came or went, or that it never existed, and what is closest.

The table is read from the packages on npm with `npm run build-names`. Nobody typed it, and no library code is run for it. For Phaser we compared it with the type definitions of five releases: 99 of 100 names agree, and the rest are names that the definitions list but the library does not export.

Methods and properties of objects, such as `renderer.outputEncoding`, are not in the table. Those are what the rules are for.

## The rules 📏

There are 32 rules for three.js (reviewed up to r188) and 27 for Phaser 3 and 4 (up to 4.3). Each one has an official source, a range of versions, and at least one test that must hit and one that must not.

The version numbers are also checked against the packages on npm: `npm run verify-packs` downloads the release before and after each change and looks for the API itself. That confirms 64 of 76 version numbers. The other 12 are deprecation dates taken from the documentation. The check is worth it, because the documentation is not always exact. Phaser 3.50 announced that `createStaticLayer` was removed, but it kept working until 3.60.

The rule format does not depend on JavaScript, so other engines can use it later. See [docs/rule-format.md](docs/rule-format.md).

## How often is it wrong? 📊

We ran it on 220 public projects, with 7,505 files that use one of the two libraries. It reported 149 places in 26 projects. We read all of them: 147 are right and 2 are wrong. In both wrong cases the project adds its own names to the library, so `THREE.OrbitControls` exists there although three.js does not have it.

Those projects also helped to find mistakes in anachrolint, so that number is flattering. On 96 projects that it had never seen, 14 of 16 reports were right.

The check against every name came later. On 1,035 other projects with 15,342 files it added 27 reports, and 24 of them are right. That is also after fixing the mistakes it made on the way. Details are in [docs/measurements.md](docs/measurements.md).

## What it cannot do 🚫

- For methods and properties of objects it only knows the changes in its rules. No findings does not mean the code is up to date.
- With a global `THREE` or `require('three')`, other scripts can add names, so a name that three.js never had is only reported there, as a warning, when it looks like a typing mistake.
- Names that are only used as TypeScript types are left to the compiler.
- Types are followed inside one file. `this.boss.setTintFill()` is caught by its unusual name, a common name like `encoding` on an unknown object is not reported.
- Phaser 2 is not covered, and neither are three.js releases before r90.
- Rules need upkeep. When your version is newer than the last review, the output says so.
- We have not measured how often AI assistants make these mistakes. Most of the recent projects in the test were clean.
- If your project is in TypeScript and its type packages match the library, the compiler already finds most removed names. anachrolint adds plain JavaScript, HTML pages, shader text, changes of meaning, and the fix.

## Questions 🤔

### ❓ It could not find a version

Name it yourself, for example `--lib three@0.170.0`. The exit code is 2 when something could not be checked.

### ❓ A line is fine as it is

Add `// anachrolint-ignore three/clock` to it, with the name of the rule, or `anachrolint-ignore-next-line` above it.

### ❓ Do I need this with TypeScript?

If your type packages match the library, the compiler already finds most removed names. anachrolint adds HTML pages, shader text, changes of meaning, and the fix.

## Similar tools 🧰

[Context7](https://github.com/upstash/context7) gives an assistant current documentation before it writes, but does not check the result. The [threejs-upgrade](https://buildwithclaude.com/skill/threejs-upgrade) skill checks three.js code against one fixed release. Phaser ships its own [migration skill](https://github.com/phaserjs/phaser/tree/master/skills/v3-to-v4-migration) for going from 3 to 4. [llm-code-validator](https://pypi.org/project/llm-code-validator/) does a similar job for Python libraries.

## License 📝

[MIT](LICENSE). Not affiliated with three.js or Phaser.
