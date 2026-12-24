import { parse } from '@babel/parser';
import { isCore, lookup, resolveModule } from './packs.js';

/**
 * Turns JavaScript or TypeScript into "facts": which parts of a library the
 * code touches. Rules are matched against facts, never against syntax, so a
 * scanner for another language only has to produce the same facts.
 *
 * Fact shapes (all have line, column, text, guarded):
 *   { kind: 'module', path, version }        a file inside the library is loaded
 *   { kind: 'symbol', module, path, open, type }   `Geometry`, `Geom.Point`, `Object3D.DefaultUp`
 *       open: the library object may have been extended by other scripts
 *       whole: '*' or 'default', how the module was imported
 *       type: the name is only used as a TypeScript type
 *   { kind: 'member', owner, sure, name, args }   property or method on an instance
 *   { kind: 'option', owner, sure, key }     key of an object passed to a constructor or method
 *   { kind: 'text', value }                  string contents, for embedded shader code
 */

const SKIP_KEYS = new Set(['loc', 'start', 'end', 'extra', 'errors', 'tokens', 'comments', 'leadingComments', 'trailingComments', 'innerComments']);
const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression', 'ObjectMethod', 'ClassMethod', 'ClassPrivateMethod']);
const LOCAL = { t: 'local' };

/** A module of the npm package or a CDN cannot be changed, a file in the project may be a modified copy. */
const isPackage = (specifier) => !/^[./]/.test(specifier);

function children(node) {
  const out = [];
  for (const key in node) {
    if (SKIP_KEYS.has(key)) continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) if (item && typeof item.type === 'string') out.push(item);
    } else if (value && typeof value.type === 'string') out.push(value);
  }
  return out;
}

export function parseSource(code, { ts, jsx }) {
  const base = ['decorators-legacy', 'explicitResourceManagement'];
  const attempts = ts
    ? [['typescript', ...(jsx ? ['jsx'] : [])], ['typescript', ...(jsx ? [] : ['jsx'])]]
    : [['jsx'], ['jsx', 'flow'], ['typescript', 'jsx']];
  let first;
  for (const plugins of attempts) {
    try {
      return parse(code, {
        sourceType: 'unambiguous',
        allowReturnOutsideFunction: true,
        allowAwaitOutsideFunction: true,
        allowSuperOutsideMethod: true,
        allowUndeclaredExports: true,
        errorRecovery: true,
        plugins: [...plugins, ...base],
      }).program;
    } catch (error) {
      first ??= error;
    }
  }
  throw first;
}

const nameOf = (node) =>
  !node ? null : node.type === 'Identifier' || node.type === 'JSXIdentifier' ? node.name : node.type === 'StringLiteral' ? node.value : null;

const isMember = (node) => node?.type === 'MemberExpression' || node?.type === 'OptionalMemberExpression';

const memberName = (node) => (node.computed ? (node.property.type === 'StringLiteral' ? node.property.value : null) : (node.property.name ?? node.property.id?.name ?? null));

/** Removes wrappers that do not change which object an expression refers to. */
function unwrap(node) {
  while (node && ['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSTypeAssertion', 'ParenthesizedExpression', 'AwaitExpression', 'TypeCastExpression', 'ChainExpression'].includes(node.type)) {
    node = node.expression ?? node.argument;
  }
  return node;
}

class Scope {
  constructor(parent, isFunction) {
    this.parent = parent;
    this.isFunction = isFunction;
    this.bindings = new Map();
  }
  declare(name, binding, hoist) {
    let scope = this;
    if (hoist) while (!scope.isFunction && scope.parent) scope = scope.parent;
    const existing = scope.bindings.get(name);
    if (existing) {
      if (binding.inits) existing.inits?.push(...binding.inits);
    } else scope.bindings.set(name, binding);
  }
  find(name) {
    for (let s = this; s; s = s.parent) if (s.bindings.has(name)) return s.bindings.get(name);
    return null;
  }
}

/**
 * @param {string} code
 * @param {{ts?: boolean, jsx?: boolean}} syntax
 * @param {ReturnType<import('./packs.js').preparePack>} pack
 * @param {object} [program] parsed code, when several packs look at the same file
 * @returns {{facts: object[], usesLibrary: boolean, versions: Map<string, boolean>}} versions named in URLs, true for the main entry
 */
export function scanScript(code, syntax, pack, program = parseSource(code, syntax)) {
  const facts = [];
  const versions = new Map();
  const contexts = new Map();
  let usesLibrary = false;
  let usesCompanion = false;

  /** Names a script adds to the library itself: `THREE.OrbitControls = OrbitControls`. */
  const attached = new Set();
  const companion = pack.companions.map((p) => new RegExp(p));
  const library = (specifier) => {
    const found = resolveModule(pack, specifier);
    if (found) {
      usesLibrary = true;
      if (found.version) versions.set(found.version, versions.get(found.version) || isCore(found.path));
    } else if (companion.some((c) => c.test(specifier))) {
      usesLibrary = true;
      usesCompanion = true;
    }
    return found;
  };

  // --- Pass 1: scopes, bindings and class fields -------------------------

  const assignments = [];
  const newClass = (node) => ({ node, fields: new Map(), own: new Set(), ctx: null });

  function bindPattern(pattern, scope, init, ctx, hoist, trail = []) {
    if (!pattern) return;
    switch (pattern.type) {
      case 'Identifier':
        scope.declare(
          pattern.name,
          { kind: 'var', inits: init ? [{ node: init, ctx, trail }] : [], annotation: pattern.typeAnnotation, ctx },
          hoist,
        );
        break;
      case 'AssignmentPattern':
        bindPattern(pattern.left, scope, init ?? (trail.length ? null : pattern.right), ctx, hoist, trail);
        break;
      case 'ObjectPattern':
        for (const p of pattern.properties) {
          if (p.type === 'RestElement') bindPattern(p.argument, scope, null, ctx, hoist);
          else bindPattern(p.value, scope, init, ctx, hoist, [...trail, nameOf(p.key)]);
        }
        break;
      case 'ArrayPattern':
        for (const e of pattern.elements) bindPattern(e, scope, null, ctx, hoist);
        break;
      case 'RestElement':
        bindPattern(pattern.argument, scope, null, ctx, hoist);
        break;
      case 'TSParameterProperty':
        bindPattern(pattern.parameter, scope, null, ctx, hoist);
        break;
    }
  }

  function declareImport(node, scope) {
    const found = library(node.source.value);
    for (const s of node.specifiers) {
      let binding = { kind: 'foreign' };
      if (found) {
        const whole = s.type !== 'ImportSpecifier' || nameOf(s.imported) === 'default';
        binding = whole ? { kind: 'ns', module: found.path, open: !isPackage(node.source.value), whole: s.type === 'ImportNamespaceSpecifier' ? '*' : 'default' } : { kind: 'sym', module: found.path, path: nameOf(s.imported) };
      }
      scope.declare(s.local.name, binding);
    }
  }

  function collect(node, scope, cls, thisClass) {
    let inner = scope;
    let innerThis = thisClass;
    let innerClass = cls;
    if (FUNCTIONS.has(node.type)) {
      inner = new Scope(scope, true);
      if (node.type === 'FunctionDeclaration' && node.id) scope.declare(node.id.name, { kind: 'local' }, false);
      if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ObjectMethod') innerThis = null;
      const ctx = { scope: inner, cls: innerThis };
      for (const p of node.params) {
        bindPattern(p, inner, null, ctx, false);
        if (p.type === 'TSParameterProperty' && innerThis) {
          const target = p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter;
          innerThis.fields.set(target.name, { inits: [], annotation: target.typeAnnotation, ctx });
        }
      }
    } else if (node.type === 'BlockStatement' || node.type === 'CatchClause' || node.type === 'SwitchStatement' || /^For/.test(node.type)) {
      inner = new Scope(scope, false);
      if (node.type === 'CatchClause' && node.param) bindPattern(node.param, inner, null, { scope: inner, cls: thisClass }, false);
    } else if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
      innerClass = newClass(node);
      innerThis = innerClass;
      innerClass.ctx = { scope, cls: thisClass };
      if (node.id) scope.declare(node.id.name, { kind: 'class', cls: innerClass });
      for (const m of node.body.body) {
        const name = nameOf(m.key) ?? m.key?.id?.name;
        if (!name || m.static) continue;
        if (/Method/.test(m.type) || m.type === 'TSDeclareMethod') innerClass.own.add(name);
        else if (/Property/.test(m.type)) {
          innerClass.own.add(name);
          innerClass.fields.set(name, {
            inits: m.value ? [{ node: m.value, ctx: { scope, cls: innerClass }, trail: [] }] : [],
            annotation: m.typeAnnotation,
            ctx: { scope, cls: innerClass },
          });
        }
      }
    }
    const ctx = { scope: inner, cls: innerThis };
    contexts.set(node, ctx);

    switch (node.type) {
      case 'ImportDeclaration':
        declareImport(node, scope);
        break;
      case 'ExportNamedDeclaration':
      case 'ExportAllDeclaration':
        if (node.source) library(node.source.value);
        break;
      case 'VariableDeclaration':
        for (const d of node.declarations) bindPattern(d.id, scope, d.init, { scope, cls: thisClass }, node.kind === 'var');
        break;
      case 'AssignmentExpression':
        if (isMember(node.left) && pack.globals.includes(nameOf(node.left.object)) && memberName(node.left)) attached.add(memberName(node.left));
        if (node.operator === '=' || node.operator === '??=' || node.operator === '||=') assignments.push({ node, ctx });
        break;
      case 'CallExpression':
      case 'OptionalCallExpression':
        if ((nameOf(node.callee) === 'require' || node.callee.type === 'Import') && node.arguments[0]?.type === 'StringLiteral') library(node.arguments[0].value);
        break;
      case 'ImportExpression':
        if (node.source.type === 'StringLiteral') library(node.source.value);
        break;
      case 'MemberExpression':
      case 'OptionalMemberExpression':
        if (pack.globals.includes(nameOf(node.object))) usesLibrary ||= 'maybe';
        break;
      case 'TSQualifiedName':
        if (pack.globals.includes(nameOf(node.left))) usesLibrary ||= 'maybe';
        break;
    }
    for (const child of children(node)) collect(child, inner, innerClass, innerThis);
  }

  const root = new Scope(null, true);
  collect(program, root, null, null);
  if (usesLibrary === 'maybe') usesLibrary = pack.globals.some((g) => !root.find(g) || root.find(g).kind === 'ns' || root.find(g).kind === 'var');

  for (const { node, ctx } of assignments) {
    const target = unwrap(node.left);
    const init = { node: node.right, ctx, trail: [] };
    if (target.type === 'Identifier') ctx.scope.find(target.name)?.inits?.push(init);
    else if (isMember(target) && unwrap(target.object).type === 'ThisExpression' && ctx.cls) {
      const name = memberName(target);
      if (!name) continue;
      const field = ctx.cls.fields.get(name);
      if (field) field.inits.push(init);
      else ctx.cls.fields.set(name, { inits: [init], annotation: null, ctx });
    }
  }

  // --- Types ----------------------------------------------------------------
  // A type is one of: { t: 'ns', module }, { t: 'sym', module, path },
  // { t: 'lib', type, sure }, { t: 'local' } (known not to be the library), null.

  const lib = (type, sure) => (type === 'this' || !type ? null : { t: 'lib', type, sure });

  function annotationType(annotation, ctx) {
    let node = annotation?.typeAnnotation ?? annotation;
    if (node?.type === 'TSUnionType') {
      const parts = node.types.filter((x) => !['TSNullKeyword', 'TSUndefinedKeyword'].includes(x.type));
      if (parts.length !== 1) return null;
      node = parts[0];
    }
    if (!node) return null;
    if (node.type !== 'TSTypeReference') return /Keyword$|TSArrayType|TSFunctionType|TSTypeLiteral|TSTupleType|TSLiteralType/.test(node.type) && node.type !== 'TSAnyKeyword' && node.type !== 'TSUnknownKeyword' ? LOCAL : null;
    const names = [];
    let n = node.typeName;
    while (n.type === 'TSQualifiedName') {
      names.unshift(n.right.name);
      n = n.left;
    }
    const base = identifierType(n.name, ctx);
    if (base?.t === 'ns') return names.length ? lib(names.join('.'), true) : null;
    if (base?.t === 'sym') return lib([base.path, ...names].join('.'), true);
    if (base?.t === 'class') return instanceOf(base.cls);
    return null;
  }

  function instanceOf(cls, depth = 0) {
    if (!cls.node.superClass) return { t: 'local', cls };
    const parent = depth > 10 ? null : typeOf(cls.node.superClass, cls.ctx);
    if (parent?.t === 'sym') return { t: 'lib', type: parent.path, sure: true, cls };
    if (parent?.t === 'class') {
      const up = instanceOf(parent.cls, depth + 1);
      return up && { ...up, cls, parentCls: parent.cls };
    }
    return parent?.t === 'local' ? { t: 'local', cls } : { t: 'unknown', cls };
  }

  function follow(type, trail) {
    for (const name of trail) {
      if (!name || !type) return null;
      type = propertyType(type, name);
    }
    return type;
  }

  const busy = new Set();
  function bindingType(binding) {
    if (!binding || busy.has(binding)) return null;
    if (binding.type !== undefined) return binding.type;
    busy.add(binding);
    let result = annotationType(binding.annotation, binding.ctx);
    if (!result) {
      const known = (binding.inits ?? [])
        .filter(({ node }) => !['NullLiteral'].includes(node.type) && nameOf(node) !== 'undefined')
        .map(({ node, ctx, trail }) => follow(typeOf(node, ctx), trail));
      // Every assignment has to agree, otherwise we do not claim to know.
      const first = known.find(Boolean);
      if (first && known.every((k) => k && k.t === first.t && k.type === first.type && k.path === first.path)) result = first;
      else if (first?.t === 'lib' && known.every((k) => !k || (k.t === 'lib' && k.type === first.type))) result = { ...first, sure: false };
    }
    busy.delete(binding);
    binding.type = result;
    return result;
  }

  function identifierType(name, ctx) {
    const b = ctx.scope.find(name);
    if (!b) return pack.globals.includes(name) ? { t: 'ns', module: '', open: true } : null;
    if (b.kind === 'ns') return { t: 'ns', module: b.module, open: b.open, whole: b.whole };
    if (b.kind === 'sym') return { t: 'sym', module: b.module, path: b.path };
    if (b.kind === 'class') return { t: 'class', cls: b.cls };
    if (b.kind === 'local') return LOCAL;
    if (b.kind === 'foreign') return null;
    return bindingType(b);
  }

  function propertyType(owner, name) {
    if (owner.cls) {
      for (let c = owner.cls; c; ) {
        const field = c.fields.get(name);
        if (field) return bindingType(field);
        if (c.own.has(name)) return LOCAL;
        const up = c.node.superClass && typeOf(c.node.superClass, c.ctx);
        c = up?.t === 'class' ? up.cls : null;
      }
    }
    if (owner.t === 'ns') return { t: 'sym', module: owner.module, path: name, open: owner.open, whole: owner.whole };
    if (owner.t === 'sym') return { t: 'sym', module: owner.module, path: `${owner.path}.${name}`, open: owner.open, whole: owner.whole };
    if (owner.t === 'lib') return lib(lookup(pack, owner.type, 'props', name), owner.sure);
    return null;
  }

  const hint = (name) => lib(pack.names[name], false);

  function typeOf(node, ctx) {
    node = unwrap(node);
    if (!node) return null;
    switch (node.type) {
      case 'Identifier':
        return identifierType(node.name, ctx) ?? (usesLibrary ? hint(node.name) : null);
      case 'ThisExpression': {
        if (ctx.cls) return instanceOf(ctx.cls);
        return usesLibrary ? hint('this') : null;
      }
      case 'NewExpression': {
        const c = typeOf(node.callee, ctx);
        if (c?.t === 'sym') return lib(c.path, true);
        if (c?.t === 'class') return instanceOf(c.cls);
        return c?.t === 'local' ? LOCAL : null;
      }
      case 'MemberExpression':
      case 'OptionalMemberExpression': {
        const name = memberName(node);
        if (!name) return null;
        const owner = typeOf(node.object, ctx);
        const direct = owner && propertyType(owner, name);
        if (direct) return direct;
        if (owner?.t === 'unknown' || !owner) {
          const base = unwrap(node.object);
          // `this.tweens` in a class whose parent we cannot see.
          if (owner?.t === 'unknown' && base.type === 'ThisExpression') {
            const scene = pack.names.this;
            const viaThis = scene && lookup(pack, scene, 'props', name);
            if (viaThis) return lib(viaThis, false);
          }
          return usesLibrary ? hint(name) : null;
        }
        return null;
      }
      case 'CallExpression':
      case 'OptionalCallExpression': {
        const callee = unwrap(node.callee);
        if (nameOf(callee) === 'require' || callee.type === 'Import') {
          const found = node.arguments[0]?.type === 'StringLiteral' && library(node.arguments[0].value);
          return found ? { t: 'ns', module: found.path, open: callee.type !== 'Import' || !isPackage(node.arguments[0].value) } : null;
        }
        if (!isMember(callee)) return null;
        const owner = typeOf(callee.object, ctx);
        const name = memberName(callee);
        if (owner?.t !== 'lib' || !name) return null;
        const returned = lookup(pack, owner.type, 'returns', name);
        if (returned) return returned === 'this' ? owner : lib(returned, owner.sure);
        return pack.fluentRegex?.test(name) ? owner : null;
      }
      case 'ImportExpression': {
        const found = node.source.type === 'StringLiteral' && library(node.source.value);
        return found ? { t: 'ns', module: found.path, open: !isPackage(node.source.value) } : null;
      }
      case 'ConditionalExpression': {
        const a = typeOf(node.consequent, ctx);
        const b = typeOf(node.alternate, ctx);
        return a && b && a.t === b.t && a.type === b.type && a.path === b.path ? a : null;
      }
      case 'LogicalExpression':
        return typeOf(node.left, ctx) ?? typeOf(node.right, ctx);
      case 'AssignmentExpression':
        return typeOf(node.right, ctx);
      case 'ObjectExpression':
      case 'ArrayExpression':
      case 'StringLiteral':
      case 'NumericLiteral':
      case 'BooleanLiteral':
      case 'TemplateLiteral':
      case 'ArrowFunctionExpression':
      case 'FunctionExpression':
      case 'RegExpLiteral':
        return LOCAL;
      default:
        return null;
    }
  }

  // --- Pass 2: facts ---------------------------------------------------------

  const textOf = (node) => code.slice(node.start, node.end).replace(/\s+/g, ' ').slice(0, 80);

  function add(node, fact, guards) {
    facts.push({ ...fact, line: node.loc.start.line, column: node.loc.start.column, text: fact.text ?? textOf(node), guarded: isGuarded(fact, guards) });
  }

  /** Code that checks what is available before using it is written for several versions on purpose. */
  function isGuarded(fact, guards) {
    const name = fact.name ?? fact.key ?? fact.path?.split('.').at(-1);
    const receiver = fact.kind === 'member' && fact.text.slice(0, -name.length - 1);
    return guards.some((g) => g.everything || g.names.has(name) || g.receivers.has(receiver));
  }

  /** What a condition finds out about availability: `typeof a.b`, `a.b !== undefined`, `'b' in a`, `REVISION > 150`. */
  function availability(test) {
    const found = { everything: false, names: new Set(), receivers: new Set() };
    const probe = (node, aboutReceiver) => {
      node = unwrap(node);
      if (isMember(node) && memberName(node)) {
        found.names.add(memberName(node));
        if (aboutReceiver) found.receivers.add(textOf(node.object));
      }
    };
    const isNothing = (n) => n.type === 'NullLiteral' || nameOf(n) === 'undefined' || (n.type === 'UnaryExpression' && n.operator === 'void');
    const visit = (raw) => {
      const node = unwrap(raw);
      if (!node) return;
      if (node.type === 'LogicalExpression') return visit(node.left), visit(node.right);
      if (node.type === 'UnaryExpression' && node.operator === '!') return visit(node.argument);
      if (isMember(node)) return probe(node, false);
      if (node.type !== 'BinaryExpression') return;
      if (/revision|version/i.test(code.slice(node.start, node.end))) found.everything = true;
      if (node.operator === 'in' && nameOf(node.left)) {
        found.names.add(nameOf(node.left));
        found.receivers.add(textOf(node.right));
      }
      for (const [side, other] of [[node.left, node.right], [node.right, node.left]]) {
        if (side.type === 'UnaryExpression' && side.operator === 'typeof') probe(side.argument, true);
        else if (isNothing(other)) probe(side, true);
      }
    };
    visit(test);
    return found;
  }

  function describeArgument(node, ctx) {
    const value = unwrap(node);
    const kind =
      value.type === 'StringLiteral' || value.type === 'TemplateLiteral' ? 'string'
      : value.type === 'ObjectExpression' ? 'object'
      : value.type === 'NumericLiteral' || value.type === 'UnaryExpression' ? 'number'
      : value.type === 'ArrowFunctionExpression' || value.type === 'FunctionExpression' ? 'function'
      : 'other';
    const type = typeOf(value, ctx);
    return {
      kind,
      value: value.type === 'StringLiteral' ? value.value : value.type === 'TemplateLiteral' ? value.quasis.map((q) => q.value.raw).join('*') : undefined,
      type: type?.t === 'lib' ? type.type : null,
      sure: type?.t === 'lib' && type.sure,
    };
  }

  function options(owner, sure, args, guards) {
    for (const arg of args) {
      const object = unwrap(arg);
      if (object?.type !== 'ObjectExpression') continue;
      for (const p of object.properties) {
        const key = p.computed ? null : nameOf(p.key);
        if (key) add(p, { kind: 'option', owner, sure, key, text: key }, guards);
      }
    }
  }

  const upperFirst = (s) => s[0].toUpperCase() + s.slice(1);

  /** Local names that are used as a value somewhere. TypeScript drops an import that is only used as a type. */
  const values = new Set();
  function collectValues(node, parent) {
    if (/^(TSTypeReference|TSTypeAnnotation|TSTypeParameter|TSInterface|TSTypeAlias|TSClassImplements|TSExpressionWithTypeArguments|TSTypeQuery|Import)/.test(node.type) && node.type !== 'ImportExpression') return;
    if ((node.type === 'Identifier' || node.type === 'JSXIdentifier') && !(isMember(parent) && parent.property === node && !parent.computed)) values.add(node.name);
    for (const child of children(node)) collectValues(child, node);
  }
  if (syntax.ts) collectValues(program, null);
  const isType = (declaration, specifier) => [declaration.importKind, declaration.exportKind, specifier.importKind, specifier.exportKind].some((k) => k === 'type' || k === 'typeof') || (Boolean(syntax.ts) && (specifier.type === 'ExportSpecifier' || !values.has(specifier.local.name)));

  function emit(node, parent, guards) {
    const ctx = contexts.get(node) ?? { scope: root, cls: null };
    let next = guards;

    if (node.type === 'IfStatement' || node.type === 'ConditionalExpression') next = [...guards, availability(node.test)];
    else if (node.type === 'LogicalExpression') next = [...guards, availability(node.left)];
    else if (node.type === 'BinaryExpression') next = [...guards, availability(node)];
    else if (node.type === 'UnaryExpression' && node.operator === 'typeof' && isMember(node.argument)) next = [...guards, { everything: false, names: new Set([memberName(node.argument)]), receivers: new Set() }];

    switch (node.type) {
      case 'ImportDeclaration':
      case 'ExportNamedDeclaration':
      case 'ExportAllDeclaration': {
        const found = node.source && resolveModule(pack, node.source.value);
        if (!found) break;
        add(node.source, { kind: 'module', path: found.path, version: found.version, text: node.source.value }, guards);
        for (const s of node.specifiers ?? []) {
          const name = nameOf(s.imported ?? s.local);
          if ((s.type === 'ImportSpecifier' || s.type === 'ExportSpecifier') && name !== 'default') add(s, { kind: 'symbol', module: found.path, path: name, text: name, open: !isPackage(node.source.value), type: isType(node, s) }, guards);
        }
        if (node.type !== 'ExportNamedDeclaration' || !node.declaration) return;
        break;
      }
      case 'CallExpression':
      case 'OptionalCallExpression': {
        const isLoad = nameOf(node.callee) === 'require' || node.callee.type === 'Import';
        const source = isLoad && node.arguments[0]?.type === 'StringLiteral' ? node.arguments[0] : null;
        const found = source && resolveModule(pack, source.value);
        if (found) add(source, { kind: 'module', path: found.path, version: found.version, text: source.value }, guards);
        const callee = unwrap(node.callee);
        if (isMember(callee) && memberName(callee)) {
          const owner = typeOf(callee.object, ctx);
          if (owner?.t === 'lib') options(`${owner.type}#${memberName(callee)}`, owner.sure, node.arguments, guards);
        }
        break;
      }
      case 'NewExpression': {
        const c = typeOf(node.callee, ctx);
        if (c?.t === 'sym') options(c.path, true, node.arguments, guards);
        break;
      }
      case 'VariableDeclarator':
        if (node.id.type === 'ObjectPattern' && node.init) {
          const from = typeOf(node.init, ctx);
          if (from?.t !== 'ns' && from?.t !== 'sym') break;
          for (const p of node.id.properties) {
            const name = p.type === 'ObjectProperty' && !p.computed && nameOf(p.key);
            if (name) add(p, { kind: 'symbol', module: from.module, path: from.path ? `${from.path}.${name}` : name, text: name, open: from.open, whole: from.whole }, guards);
          }
        }
        break;
      case 'TSQualifiedName': {
        if (parent?.type === 'TSQualifiedName') break;
        const names = [];
        let n = node;
        while (n.type === 'TSQualifiedName') {
          names.unshift(n.right.name);
          n = n.left;
        }
        const base = n.type === 'Identifier' && identifierType(n.name, ctx);
        if (base?.t === 'ns') add(node, { kind: 'symbol', module: base.module, path: names.join('.'), type: true }, guards);
        break;
      }
      case 'MemberExpression':
      case 'OptionalMemberExpression': {
        const name = memberName(node);
        if (!name) break;
        const own = typeOf(node, ctx);
        if (own?.t === 'sym') {
          // Only the longest chain is a fact: `Object3D.DefaultUp`, not also `Object3D`.
          const longer = isMember(parent) && parent.object === node && memberName(parent);
          if (!longer && !attached.has(own.path.split('.')[0])) add(node, { kind: 'symbol', module: own.module, path: own.path, open: own.open, whole: own.whole }, guards);
          break;
        }
        const owner = typeOf(node.object, ctx);
        if (owner?.t === 'local' || owner?.t === 'class' || owner?.t === 'sym' || owner?.t === 'ns') break;
        if (owner?.cls && unwrap(node.object).type === 'ThisExpression' && definesItself(owner.cls, name)) break;
        const call = (parent?.type === 'CallExpression' || parent?.type === 'OptionalCallExpression') && parent.callee === node ? parent : null;
        const isWrite = parent?.type === 'AssignmentExpression' && parent.left === node;
        add(
          node.property,
          {
            kind: 'member',
            owner: owner?.t === 'lib' ? owner.type : null,
            sure: owner?.t === 'lib' && owner.sure,
            name,
            args: call ? call.arguments.map((a) => describeArgument(a, contexts.get(a) ?? ctx)) : null,
            write: isWrite,
            text: textOf(node),
          },
          guards,
        );
        break;
      }
      case 'JSXOpeningElement': {
        // React Three Fiber turns <meshBasicMaterial skinning /> into the class of that name.
        const tag = nameOf(node.name);
        if (!usesCompanion || !tag || !/^[a-z]+[A-Z]/.test(tag)) break;
        const path = upperFirst(tag);
        add(node.name, { kind: 'symbol', module: '', path, jsx: true, text: tag }, guards);
        for (const a of node.attributes) if (a.type === 'JSXAttribute' && nameOf(a.name)) add(a, { kind: 'option', owner: path, sure: true, key: nameOf(a.name), text: nameOf(a.name) }, guards);
        break;
      }
      case 'StringLiteral':
        add(node, { kind: 'text', value: node.value }, guards);
        break;
      case 'TemplateElement':
        // One fact per line, so a finding inside a long shader points at the right line.
        node.value.raw.split(/\r?\n/).forEach((value, i) => {
          if (!value.trim()) return;
          const line = node.loc.start.line + i;
          const column = i === 0 ? node.loc.start.column : value.search(/\S/);
          facts.push({ kind: 'text', value, line, column, text: value.trim().slice(0, 80), guarded: isGuarded({ kind: 'text' }, guards) });
        });
        break;
    }
    for (const child of children(node)) emit(child, node, next);
  }

  function definesItself(cls, name) {
    for (let c = cls; c; ) {
      if (c.own.has(name)) return true;
      const up = c.node.superClass && typeOf(c.node.superClass, c.ctx);
      c = up?.t === 'class' ? up.cls : null;
    }
    return false;
  }

  emit(program, null, []);
  return { facts, usesLibrary: Boolean(usesLibrary), versions };
}
