import path from 'node:path';

const SCRIPT_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx']);
const MARKUP_EXTENSIONS = new Set(['.html', '.htm', '.vue', '.svelte', '.astro']);
const SHADER_EXTENSIONS = new Set(['.glsl', '.vert', '.frag', '.vs', '.fs']);

export const isSupported = (file) => {
  const ext = path.extname(file).toLowerCase();
  return SCRIPT_EXTENSIONS.has(ext) || MARKUP_EXTENSIONS.has(ext) || SHADER_EXTENSIONS.has(ext);
};

function lineAndColumn(text, offset) {
  const before = text.slice(0, offset);
  const line = before.split('\n').length;
  return { line, column: offset - (before.lastIndexOf('\n') + 1) };
}

/**
 * Splits a file into pieces a scanner understands.
 * Each piece keeps its position in the file so findings point at the real line.
 */
export function extract(file, text) {
  const ext = path.extname(file).toLowerCase();
  const result = { scripts: [], srcs: [], importMap: {}, shader: null };
  if (SHADER_EXTENSIONS.has(ext)) {
    result.shader = text;
    return result;
  }
  // Tiled saves tilesets as XML with the same .tsx ending as TypeScript.
  if (ext === '.tsx' && /^\s*<\?xml/.test(text.slice(0, 200))) return result;
  if (SCRIPT_EXTENSIONS.has(ext)) {
    const ts = /\.[mc]?tsx?$/.test(ext);
    result.scripts.push({ code: text, line: 1, column: 0, ts, jsx: !ts || ext === '.tsx' });
    return result;
  }
  // Blank out HTML comments first: a commented-out <script> is not in use.
  const live = text.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
  if (ext === '.astro') {
    const front = /^\s*---\r?\n([\s\S]*?)\r?\n---/.exec(live);
    if (front) {
      const offset = front.index + front[0].indexOf(front[1], 3);
      result.scripts.push({ code: front[1], ...lineAndColumn(text, offset), ts: true, jsx: true });
    }
  }
  const tag = /<script\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/script\s*>/gi;
  for (const m of live.matchAll(tag)) {
    const attr = (name) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(m[1])?.slice(1).find(Boolean);
    const type = (attr('type') ?? '').toLowerCase();
    const at = lineAndColumn(text, m.index);
    const src = attr('src');
    if (src) result.srcs.push({ src, ...at });
    if (type === 'importmap') {
      try {
        Object.assign(result.importMap, JSON.parse(m[2]).imports);
      } catch {
        // A broken import map is the browser's problem to report, not ours.
      }
      continue;
    }
    if (!m[2].trim()) continue;
    if (/shader|glsl/.test(type)) {
      result.scripts.push({ shaderText: m[2], ...lineAndColumn(text, m.index + m[0].indexOf('>') + 1) });
      continue;
    }
    if (type && !/javascript|module|babel|jsx|typescript|ecmascript/.test(type)) continue;
    const bodyOffset = m.index + m[0].length - m[2].length - /<\/script\s*>$/i.exec(m[0])[0].length;
    const lang = attr('lang') ?? '';
    result.scripts.push({
      code: m[2],
      ...lineAndColumn(text, bodyOffset),
      ts: /^tsx?$/.test(lang) || /typescript/.test(type),
      jsx: !/^ts$/.test(lang),
    });
  }
  return result;
}
