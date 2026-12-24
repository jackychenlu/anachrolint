# anachrolint

[繁體中文](README.zh-TW.md)

Finds API calls that do not belong to the version of the library your project is pinned to. It covers three.js and Phaser so far.

AI assistants mix up library versions. They write `renderer.outputEncoding` in a project on r170, or `outputColorSpace` on a page that loads r128. Both are ignored without any error, and the colors are simply wrong. anachrolint reads your lockfile first and then checks the code against that exact version, in both directions: calls that are already gone, and calls that do not exist yet. It also finds names that were never in the library at all, and tells you where the real one is.

```
examples/phaser/level.js
  7:10  error  hero.setTintFill is gone since 4.0.0, this project uses 4.2.1
      fix: Call setTint(color).setTintMode(Phaser.TintModes.FILL).
  11:11  warning  trail.draw means something else since 4.0.0, this project uses 4.2.1
      fix: Call render() on the texture after the draw calls, otherwise nothing shows up.

examples/three-old/index.html
  7:35  error  THREE.CapsuleGeometry does not exist before r139, this project uses r128
      fix: This version has no capsule. Combine a cylinder with two spheres, or upgrade to r139 or later.

examples/three-new/loader.js
  2:10  error  WebGPURenderer is not in any release of three under this name, this project uses r170
      fix: Import WebGPURenderer from 'three/webgpu'.
  3:36  error  three/addons/RoundedBoxGeometry.js is not in any release of three at this path, this project uses r170
      fix: Import it from 'three/addons/geometries/RoundedBoxGeometry.js'.
```

Every finding also links to the official note about the change. The rules are fixed data, no AI model is asked and nothing leaves your computer.

## Try it

You need Node 20 or newer. In your project:

```
npx --allow-git=root github:jackychenlu/anachrolint
```

npm 12 refuses packages from GitHub without that flag, older versions ignore it. It is not on npm yet. To see it find something, clone this repository and run `npm install` and `npm run example`.

To let an assistant check its own work, add this to `AGENTS.md` or `CLAUDE.md`:

```
After you edit three.js or Phaser code, run `npx --allow-git=root github:jackychenlu/anachrolint --diff` and fix what it reports.
```

`--diff` only reports lines that changed since the last commit, so old problems stay out of the way.

## Options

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

## Where the version comes from

1. A CDN address or import map in the page, or the copy of the library next to it.
2. `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock` or `bun.lock`.
3. The copy in `node_modules`.
4. The lowest version that `package.json` allows.

It reads JavaScript, TypeScript, JSX, HTML, Vue, Svelte, Astro and shader files. Build output and minified files are skipped.

## Every name, release by release

anachrolint carries a table of every name that three.js and Phaser export, for all 156 releases of three.js from r90 to r188 and all 65 of Phaser from 3.0 to 4.3. That covers `THREE.*`, the files and names in `three/addons`, `three/webgpu` and `three/tsl`, and the whole `Phaser.*` tree down to single key codes. When your code uses one that your version does not have, you learn when it came or went, or that it never existed, and what is closest.

The table is read from the packages on npm with `npm run build-names`. Nobody typed it, and no library code is run for it. For Phaser we compared it with the type definitions of five releases: 99 of 100 names agree, and the rest are names that the definitions list but the library does not export.

Methods and properties of objects, such as `renderer.outputEncoding`, are not in the table. Those are what the rules are for.

## The rules

There are 32 rules for three.js (reviewed up to r188) and 27 for Phaser 3 and 4 (up to 4.3). Each one has an official source, a range of versions, and at least one test that must hit and one that must not.

The version numbers are also checked against the packages on npm: `npm run verify-packs` downloads the release before and after each change and looks for the API itself. That confirms 64 of 76 version numbers. The other 12 are deprecation dates taken from the documentation. The check is worth it, because the documentation is not always exact. Phaser 3.50 announced that `createStaticLayer` was removed, but it kept working until 3.60.

The rule format does not depend on JavaScript, so other engines can use it later. See [docs/rule-format.md](docs/rule-format.md).

## How often is it wrong?

We ran it on 220 public projects, with 7,505 files that use one of the two libraries. It reported 149 places in 26 projects. We read all of them: 147 are right and 2 are wrong. In both wrong cases the project adds its own names to the library, so `THREE.OrbitControls` exists there although three.js does not have it.

Those projects also helped to find mistakes in anachrolint, so that number is flattering. On 96 projects that it had never seen, 14 of 16 reports were right.

The check against every name came later. On 1,035 other projects with 15,342 files it added 27 reports, and 24 of them are right. That is also after fixing the mistakes it made on the way. Details are in [docs/measurements.md](docs/measurements.md).

## What it cannot do

- For methods and properties of objects it only knows the changes in its rules. No findings does not mean the code is up to date.
- With a global `THREE` or `require('three')`, other scripts can add names, so a name that three.js never had is only reported there, as a warning, when it looks like a typing mistake.
- Names that are only used as TypeScript types are left to the compiler.
- Types are followed inside one file. `this.boss.setTintFill()` is caught by its unusual name, a common name like `encoding` on an unknown object is not reported.
- Phaser 2 is not covered, and neither are three.js releases before r90.
- Rules need upkeep. When your version is newer than the last review, the output says so.
- We have not measured how often AI assistants make these mistakes. Most of the recent projects in the test were clean.
- If your project is in TypeScript and its type packages match the library, the compiler already finds most removed names. anachrolint adds plain JavaScript, HTML pages, shader text, changes of meaning, and the fix.

## Similar tools

[Context7](https://github.com/upstash/context7) gives an assistant current documentation before it writes, but does not check the result. The [threejs-upgrade](https://buildwithclaude.com/skill/threejs-upgrade) skill checks three.js code against one fixed release. Phaser ships its own [migration skill](https://github.com/phaserjs/phaser/tree/master/skills/v3-to-v4-migration) for going from 3 to 4. [llm-code-validator](https://pypi.org/project/llm-code-validator/) does a similar job for Python libraries.

## License

[MIT](LICENSE). Not affiliated with three.js or Phaser.
