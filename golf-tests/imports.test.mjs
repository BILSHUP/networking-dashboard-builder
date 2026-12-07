// Regression guard: every relative import between the app's modules must name something the target
// module actually exports. A merge that drops an export (or a whole function) otherwise only shows up as
// "the app does not boot" in a browser, because ES module linking fails before any code runs.
// Plain text parsing, no browser: runs in CI with the rest of test:golf.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../public/golf');
const JS = join(ROOT, 'js');

/**
 * Remove comments and blank out string/template contents so a commented-out import never counts. Module
 * specifiers (strings right after `from` / `import`) are kept. Templates are skipped as a whole, including
 * code and nested templates inside their ${...} parts. (Regex literals are rare in this code base and
 * contain no quotes or slashes-star sequences that would confuse this.)
 */
export function stripCode(src) {
  const n = src.length;
  let out = '';
  // index just past the string/template/comment starting at i
  const skipString = (i) => { const q = src[i++]; while (i < n && src[i] !== q && src[i] !== '\n') i += src[i] === '\\' ? 2 : 1; return i + 1; };
  const skipTemplate = (i) => {
    i++;
    while (i < n) {
      const c = src[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '`') return i + 1;
      if (c === '$' && src[i + 1] === '{') { i = skipCode(i + 2, true); continue; }
      i++;
    }
    return n;
  };
  // code inside ${...}: returns the index past the matching }
  const skipCode = (i) => {
    let depth = 0;
    while (i < n) {
      const c = src[i], d = src[i + 1];
      if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') i++; continue; }
      if (c === '/' && d === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; continue; }
      if (c === "'" || c === '"') { i = skipString(i); continue; }
      if (c === '`') { i = skipTemplate(i); continue; }
      if (c === '{') depth++;
      else if (c === '}') { if (!depth) return i + 1; depth--; }
      i++;
    }
    return n;
  };
  let i = 0;
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && d === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; out += ' '; continue; }
    if (c === '`') { const e = skipTemplate(i); out += '``' + '\n'.repeat((src.slice(i, e).match(/\n/g) || []).length); i = e; continue; }
    if (c === "'" || c === '"') {
      const e = skipString(i), body = src.slice(i + 1, e - 1);
      out += c + (/\b(from|import)\s*$/.test(out) ? body : '') + c; i = e; continue;
    }
    out += c; i++;
  }
  return out;
}

const names = (list) => list.split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const m = s.match(/^(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?$/); return m ? { name: m[1], local: m[2] || m[1] } : { bad: s }; });

/** Named exports of a module: export function/class/const/let/var, export { a, b as c }, export default. */
export function exportsOf(src) {
  const s = stripCode(src), out = new Set();
  for (const m of s.matchAll(/\bexport\s+(?:async\s+)?(?:function\*?|class)\s+([\w$]+)/g)) out.add(m[1]);
  for (const m of s.matchAll(/\bexport\s+(?:const|let|var)\s+([^;=]+?)\s*=/g)) {
    const lhs = m[1].trim();
    if (/^[\w$]+$/.test(lhs)) out.add(lhs);
    else for (const p of lhs.replace(/^[{[]|[}\]]$/g, '').split(',')) { const k = p.split(':').pop().trim(); if (/^[\w$]+$/.test(k)) out.add(k); }
  }
  // export const a = 1, b = 2;
  for (const m of s.matchAll(/\bexport\s+(?:const|let|var)\s+([^;]+);/g)) for (const p of m[1].split(/,(?![^([{]*[)\]}])/)) { const k = p.trim().match(/^([\w$]+)\s*=/); if (k) out.add(k[1]); }
  for (const m of s.matchAll(/\bexport\s*\{([^}]*)\}(?!\s*from)/g)) for (const x of m[1].split(',')) { const k = x.trim().split(/\s+as\s+/).pop(); if (k) out.add(k); }
  if (/\bexport\s+default\b/.test(s)) out.add('default');
  return out;
}

/** Static imports and re-exports with a relative specifier: [{ spec, names: [{name}], line }]. */
export function importsOf(src) {
  const s = stripCode(src), out = [];
  const line = (idx) => s.slice(0, idx).split('\n').length;
  for (const m of s.matchAll(/\bimport\s+([\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*(['"])(\.{1,2}\/[^'"]+)\3/g)) out.push({ spec: m[4], names: names(m[2]), def: !!m[1], line: line(m.index) });
  for (const m of s.matchAll(/\bimport\s+([\w$]+)\s+from\s*(['"])(\.{1,2}\/[^'"]+)\2/g)) out.push({ spec: m[3], names: [{ name: 'default', local: m[1] }], line: line(m.index) });
  for (const m of s.matchAll(/\bimport\s*\*\s*as\s+[\w$]+\s+from\s*(['"])(\.{1,2}\/[^'"]+)\1/g)) out.push({ spec: m[2], names: [], line: line(m.index) });
  for (const m of s.matchAll(/\bimport\s*(['"])(\.{1,2}\/[^'"]+)\1/g)) out.push({ spec: m[2], names: [], line: line(m.index) });
  for (const m of s.matchAll(/\bexport\s*\{([^}]*)\}\s*from\s*(['"])(\.{1,2}\/[^'"]+)\2/g)) out.push({ spec: m[3], names: names(m[1]), line: line(m.index) });
  return out;
}

const modules = readdirSync(JS).filter((f) => f.endsWith('.js')).sort();

test('parser sanity: finds imports and exports, ignores commented-out code', () => {
  const src = `// import { gone } from './nope.js';\n/* export function hidden() {} */\nimport { a, b as c } from './x.js';\nimport d, { e } from "../y.js";\nexport function f() {}\nexport const g = 1, h = () => 2;\nexport { i, j as k };\nconst s = 'import { z } from "./q.js"';`;
  assert.deepEqual(importsOf(src).map((x) => [x.spec, x.names.map((n) => n.name)]), [['./x.js', ['a', 'b']], ['../y.js', ['e']]]);
  assert.deepEqual([...exportsOf(src)].sort(), ['f', 'g', 'h', 'i', 'k']);
});

test('app modules: every relative import resolves to an existing file and a real export', () => {
  assert.ok(modules.length >= 10, 'found the app modules');
  const problems = [];
  let checked = 0;
  for (const f of modules) {
    const src = readFileSync(join(JS, f), 'utf8');
    for (const imp of importsOf(src)) {
      const target = resolve(JS, imp.spec);
      if (!existsSync(target)) { problems.push(`${f}:${imp.line} imports ${imp.spec}, which does not exist`); continue; }
      const ex = exportsOf(readFileSync(target, 'utf8'));
      for (const n of imp.names) {
        checked++;
        if (n.bad) problems.push(`${f}:${imp.line} could not parse import name "${n.bad}"`);
        else if (!ex.has(n.name)) problems.push(`${f}:${imp.line} imports { ${n.name} } from ${imp.spec}, which does not export it`);
      }
    }
  }
  assert.ok(checked > 50, `checked ${checked} imported names`);
  assert.deepEqual(problems, []);
});

test('app modules: no name is imported twice into one module, and every imported name is unique per module', () => {
  const problems = [];
  for (const f of modules) {
    const seen = new Map();
    for (const imp of importsOf(readFileSync(join(JS, f), 'utf8'))) for (const n of imp.names) {
      if (seen.has(n.local)) problems.push(`${f}: ${n.local} imported from both ${seen.get(n.local)} and ${imp.spec}`);
      seen.set(n.local, imp.spec);
    }
  }
  assert.deepEqual(problems, []);
});

test('entry point: index.html boots js/app.js, and every module is reachable from it (or is a worker)', () => {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  assert.match(html, /<script type="module" src="js\/app\.js">/);
  const seen = new Set(), stack = ['app.js'];
  while (stack.length) {
    const f = stack.pop(); if (seen.has(f)) continue; seen.add(f);
    for (const imp of importsOf(readFileSync(join(JS, f), 'utf8'))) if (imp.spec.startsWith('./')) stack.push(imp.spec.slice(2));
  }
  // modules the app does not load yet, used by the node tools only
  const TOOL_ONLY = ['landing.js']; // landing extrapolation, scored by golf-tests/landing-score.mjs on radar shots
  assert.deepEqual(modules.filter((f) => !seen.has(f) && !TOOL_ONLY.includes(f)), [], 'no orphaned module');
});
