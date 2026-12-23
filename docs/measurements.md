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
