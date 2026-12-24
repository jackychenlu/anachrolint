# Rule format

A rule pack is one JSON file for one library: [three.json](../packs/three.json), [phaser.json](../packs/phaser.json). The [schema](../schema/pack.schema.json) describes every field.

## A rule

```json
{
  "id": "geom-point",
  "title": "Phaser.Geom.Point was removed",
  "removed": "4.0.0",
  "match": [{ "symbol": "Geom.Point" }],
  "fix": "Use Phaser.Math.Vector2.",
  "sources": [{ "title": "Migration Guide", "url": "https://github.com/phaserjs/phaser/..." }],
  "evidence": { "exists": { "file": "src/geom/point/Point.js" } },
  "tests": {
    "hit": [{ "version": "4.0.0", "code": "const p = new Phaser.Geom.Point(1, 2);" }],
    "miss": [{ "version": "3.90.0", "code": "const p = new Phaser.Geom.Point(1, 2);" }]
  }
}
```

### Versions

| Field | Meaning | Report |
| :-- | :-- | :-- |
| `added` | First version that has the API | Error before it. `before` says what to write instead |
| `deprecated` | Still works, on its way out | Warning |
| `changed` | The same call does something else | Warning |
| `removed` | First version without it | Error |

A rule can use several, for example `preFX`, which was added in 3.60 and removed in 4.0.

### Matching

| Matcher | Finds |
| :-- | :-- |
| `symbol` | A name in the library, such as `Geometry` or `Math.PI2`. Add `module` for names exported by an add-on |
| `module` | An imported file, such as `examples/jsm/loaders/RGBELoader.js`. `*` at the end matches a folder |
| `member` + `on` | A property or method of an object of that type. `args`, `called` and `written` narrow it down |
| `option` + `of` | A key in a settings object: `"of": "TextGeometry"` for a constructor, `"Tweens.TweenManager#add"` for a method |
| `text` | A pattern inside strings and shader files |

`loose: true` also accepts objects of unknown type and reports them as "likely". Use it only for names that nothing else has. `unless` turns the rule off for a file in which another matcher finds something.

### Evidence

`evidence` tells `npm run verify-packs` where to look in the npm package: `exists` for `added` and `removed`, `deprecated` and `changed` for the other two. A plain exported symbol of three.js needs no entry.

## Names without a rule

[packs/names/](../packs/names) lists every name that a library exports and the releases it is in, so a name that is simply gone, or not there yet, needs no rule. Write one when there is more to say than that, or when the change is about a method, a property or a meaning. A rule always wins over the table. For a name whose replacement is obvious, one line under `renamed` in the pack is enough.

After a new release run `npm run build-names`, which reads the packages from npm.

## Adding a rule

1. Find the official note about the change. A rule without one is not accepted.
2. Write the rule in your own words, with one test that hits and one that does not.
3. Run `npm test` and `npm run verify-packs <library> <rule-id>`.

## Other languages

Rules never mention JavaScript syntax. A scanner reads the code and produces facts, and rules are matched against the facts:

```js
{ kind: 'module', path }
{ kind: 'symbol', module, path }
{ kind: 'member', owner, sure, name, args, write }
{ kind: 'option', owner, sure, key }
{ kind: 'text', value }
```

A pack for Godot or Unity sets `language` to `gdscript` or `csharp` and describes the types of that engine in `types`, in the same way as the Phaser pack does. What is missing is a scanner that produces these facts, next to [scan-js.js](../src/scan-js.js), and a way to read the engine version, such as `project.godot` or `ProjectVersion.txt`. Neither exists yet.
