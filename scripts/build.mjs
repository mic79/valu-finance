// Build step for Cloudflare: copy the app into dist/ and precompile every Vue template,
// so production can run Vue's runtime-only build under a Content-Security-Policy
// without 'unsafe-eval'. The source stays a no-build app: open it directly for development.
//
// What it does, for the app at the root (and dev/ if present):
// 1. Each component's `template: `...`` becomes `render: (compiled function)`.
// 2. The root template (the inside of <div id="app"> in index.html, read the way a browser
//    parses it) is compiled and added as `render` to the createApp({...}) call in app.js.
// 3. vendor/vue.global.prod.js is replaced by Vue's runtime-only build of the same version.
// The build fails loudly on anything it cannot convert, so a broken app is never deployed.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as acorn from 'acorn';
import * as walk from 'acorn-walk';
import * as parse5 from 'parse5';
import { compile } from '@vue/compiler-dom';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const OUT = path.join(ROOT, 'dist');
const SKIP = new Set(['.git', 'node_modules', 'dist', 'scripts', '.wrangler']);
const VUE_VERSION = require('vue/package.json').version;
const RUNTIME = fs.readFileSync(require.resolve('vue/dist/vue.runtime.global.prod.js'), 'utf8');

function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) copyTree(a, b);
    else fs.copyFileSync(a, b);
  }
}

function compileTemplate(tpl, where) {
  const { code } = compile(tpl, {
    mode: 'function',
    prefixIdentifiers: true,
    hoistStatic: true,
    cacheHandlers: true,
    onError(err) { throw new Error(`${where}: template error: ${err.message}`); },
    onWarn(w) { console.warn(`${where}: template warning: ${w.message}`); },
  });
  return `(function () {\n${code}\n})()`;
}

// A string literal, a template literal without ${}, or '...' + '...' chains of those.
function staticString(v) {
  if (v.type === 'TemplateLiteral' && v.expressions.length === 0) return v.quasis[0].value.cooked;
  if (v.type === 'Literal' && typeof v.value === 'string') return v.value;
  if (v.type === 'BinaryExpression' && v.operator === '+') {
    const a = staticString(v.left), b = staticString(v.right);
    return a === null || b === null ? null : a + b;
  }
  return null;
}

function precompileComponents(file) {
  const src = fs.readFileSync(file, 'utf8');
  if (!/\btemplate\s*:/.test(src)) return 0;
  const ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'module' });
  const edits = [];
  walk.full(ast, (node) => {
    if (node.type !== 'Property' || node.computed) return;
    const key = node.key.type === 'Identifier' ? node.key.name : node.key.value;
    if (key !== 'template') return;
    const tpl = staticString(node.value);
    if (tpl === null) throw new Error(`${file}: template is not a plain string; cannot precompile`);
    edits.push([node.start, node.end, `render: ${compileTemplate(tpl, file)}`]);
  });
  let out = src;
  for (const [s, e, text] of edits.sort((a, b) => b[0] - a[0])) out = out.slice(0, s) + text + out.slice(e);
  fs.writeFileSync(file, out);
  return edits.length;
}

function findById(node, id) {
  if (node.attrs && node.attrs.some((a) => a.name === 'id' && a.value === id)) return node;
  for (const c of node.childNodes || []) {
    const hit = findById(c.content || c, id);
    if (hit) return hit;
  }
  return null;
}

function precompileRoot(dir) {
  const htmlFile = path.join(dir, 'index.html');
  const appFile = path.join(dir, 'app.js');
  const appEl = findById(parse5.parse(fs.readFileSync(htmlFile, 'utf8')), 'app');
  if (!appEl) throw new Error(`${htmlFile}: no <div id="app">`);
  // parse5 serializes exactly what a browser's innerHTML would give Vue at mount time.
  const tpl = parse5.serialize(appEl);
  const app = fs.readFileSync(appFile, 'utf8');
  const marker = 'createApp({';
  if (app.split(marker).length !== 2) throw new Error(`${appFile}: expected exactly one "${marker}"`);
  fs.writeFileSync(appFile, app.replace(marker, `${marker}\n  render: ${compileTemplate(tpl, htmlFile + '#app')},`));
}

function swapVue(dir) {
  const f = path.join(dir, 'vendor', 'vue.global.prod.js');
  const cur = fs.readFileSync(f, 'utf8');
  const m = cur.match(/vue v(\d+\.\d+\.\d+)/);
  if (!m || m[1] !== VUE_VERSION) throw new Error(`${f}: Vue ${m && m[1]} but the compiler is ${VUE_VERSION}; update package.json`);
  fs.writeFileSync(f, RUNTIME);
}

fs.rmSync(OUT, { recursive: true, force: true });
copyTree(ROOT, OUT);
for (const d of ['.', 'dev']) {
  const dir = path.join(OUT, d);
  if (!fs.existsSync(path.join(dir, 'index.html')) || !fs.existsSync(path.join(dir, 'app.js'))) continue;
  let n = 0;
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.js')) n += precompileComponents(path.join(dir, f));
  precompileRoot(dir);
  swapVue(dir);
  // Nothing should still need the template compiler.
  for (const f of fs.readdirSync(dir)) {
    if (f.endsWith('.js') && /\btemplate\s*:\s*[`'"]/.test(fs.readFileSync(path.join(dir, f), 'utf8'))) {
      throw new Error(`${path.join(d, f)} still has a template`);
    }
  }
  console.log(`${d}: precompiled ${n} component templates + root template (Vue ${VUE_VERSION} runtime)`);
}
