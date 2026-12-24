# Measurements

Taken on 23 December 2026 with version 0.1.0. We only read these projects. No issues or pull requests were opened.

## What was tested

220 public GitHub projects, found with searches such as `topic:phaser3` and `topic:threejs`, sorted by stars, plus some well-known libraries. 182 of them have files that could be checked: 5,590 files with three.js and 1,915 with Phaser.

| | |
| :-- | --: |
| Files checked | 7,505 |
| Reports | 149 (43 errors, 106 warnings) |
| Projects with reports | 26 |
| Right | 147 |
| Wrong | 2 |
| Files without a known version, reported as not checked | 681 |
| Files on versions the rules do not cover | 258 |

One person's reading decides what is right: the call is in the file, on an object from the library, and the project's version is one where the rule applies.

- **Wrong:** one project maps `three` to its own bundle, which also exports `GLTFLoader`. Another runs its scripts in an environment that adds `THREE.OrbitControls`.
- **Right, but too severe:** 5 of the errors are in demo scripts whose pages load an older three.js than the lockfile says. The calls are deprecated there, not gone.

The most common reports were `THREE.Math` (32), `Clock` (23), `PCFSoftShadowMap` (23) and `addAttribute` (24, mostly in copied loaders).

## On unseen projects

The number above is too kind, because we fixed mistakes along the way. These are the first runs on projects that anachrolint had never seen:

| Run | Projects | Reports | Right | Cause of the wrong ones |
| :-- | --: | --: | --: | :-- |
| First | 72 | 74 | 10 | 57 in bundled output files, 7 from a `peerDependencies` range that was mistaken for the pinned version |
| Second, after fixing both | 96 | 16 | 14 | 2 on one line, in a project on a beta of Phaser 3.60 that still had the old API |

The beta case is fixed too.

## What it misses

For three.js there is an independent check: every name imported from `three`, compared with what that release really exports. We ran it on the three.js projects of the first two rounds. Leaving out TypeScript types and names that projects add themselves, the missing names without a rule were rare old ones such as `MultiMaterial`. There is no such check for methods and properties, or for Phaser, so we do not know how many of those are missed.

## Every name, release by release

Taken on 24 December 2026, for the check against all exported names (`unknown-name` and `unknown-file`). The projects are 1,468 public ones that GitHub's search gives for three.js and Phaser. 1,035 of them have files that could be checked, 15,342 files in all.

| | |
| :-- | --: |
| Reports by the rules | 274 |
| Reports by the name tables | 27, in 11 projects |
| Right | 24 |
| Wrong | 3 |

We read all 27. Typical ones are `Phaser.Math.clamp` instead of `Clamp`, `Phaser.Physics.ARCADE`, `RGBFormat` on r137, and an add-on imported from a folder that never existed.

- **Wrong:** two old pages use `import * as THREE`, but their bundler hands them the global `THREE`, to which a script has added `OrbitControls`. anachrolint says "likely" there. One file is written for Phaser 2 and lies in a project that uses Phaser 3.

This is the last of several runs, and mistakes that we saw on the way are fixed, so the share of wrong ones is flattering. The projects came in three groups. The first run on each group had these mistakes:

| Group | Projects | Reports by the tables | Right | Cause of the wrong ones |
| :-- | --: | --: | --: | :-- |
| First | 372 | 39 | 16 | 19 addresses ending in `?external=three`, 2 default imports, 1 dynamic import, 1 page with a global `THREE` |
| Second | 498 | 10 | 2 | 5 because the table was missing a part of Phaser, 2 in a page that loads `three.webgpu.js` as `three`, 1 page with a global `THREE` |
| Third | 598 | 35 | 6 | 28 own files next to a copy of the add-ons, 1 file for Phaser 2 |

Mistakes like these are in the code that decides what counts as the library. The tables themselves were compared with the type definitions of Phaser 3.24.1, 3.55.2, 3.60.0, 3.90.0 and 4.3.0.
