// Second, independent source of changes: diff the public typings between versions.
// For each entry module: exported names (+ members of exported classes/interfaces, one level),
// each with a deprecated flag. Diff pre -> post: removed, newly deprecated, added.
// Then match the diff against the hand-curated records to see what the changelogs missed.
// Output: out/apidiff.json, prints coverage.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { RECORDS } from './records.mjs';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const ROOT = path.dirname(new URL(import.meta.url).pathname);
const PROBE = path.join(ROOT, 'raw', 'probe');

const RNFB = ['app', 'ai', 'analytics', 'app-check', 'auth', 'firestore', 'functions', 'messaging', 'remote-config', 'storage', 'database', 'crashlytics', 'perf', 'installations', 'in-app-messaging', 'app-distribution', 'ml'].map(p => `@react-native-firebase/${p}`);
const FB = ['ai', 'app', 'app-check', 'analytics', 'auth', 'firestore', 'storage', 'messaging', 'remote-config', 'functions', 'database', 'performance', 'installations', 'data-connect'].map(p => `firebase/${p}`);
const EXPO = ['expo-router', 'expo-router/react-navigation', 'expo-router/js-stack', 'expo-router/drawer', 'expo-router/stack', 'expo-router/tabs', 'expo-router/unstable-native-tabs',
  'expo-file-system', 'expo-sqlite', 'expo-calendar', 'expo-font', 'expo-notifications', 'expo-updates', 'expo-modules-core'];
export const PAIRS = [
  ['rn', 'rn086s', 'rn087', ['react-native']], ['rn', 'rn087', 'rn088', ['react-native']], ['rn', 'rn088', 'rn089', ['react-native']],
  ['rn-legacy-to-strict', 'rn086', 'rn087', ['react-native']],
  ['expo', 'ex57', 'ex58', EXPO],
  ['firebase', 'fb1216', 'fb1217', FB], ['firebase', 'fb1217', 'fb1218', FB], ['firebase', 'fb1218', 'fb1219', FB], ['firebase', 'fb1219', 'fb132', FB], ['firebase', 'fb132', 'fb134', FB],
  ['rnfb', 'rnfb25', 'rnfb26', RNFB], ['rnfb', 'rnfb26', 'rnfb27', RNFB],
];

function surface(sb, mods) {
  const dir = path.join(PROBE, sb);
  const cfg = ts.parseJsonConfigFileContent(ts.readConfigFile(dir + '/tsconfig.json', ts.sys.readFile).config, ts.sys, dir);
  const file = path.join(dir, 'snippet.tsx');
  const text = mods.map((m, i) => `import * as m${i} from '${m}';`).join('\n');
  const host = ts.createCompilerHost(cfg.options); const orig = host.readFile, origExists = host.fileExists;
  host.readFile = f => (f === file ? text : orig(f)); host.fileExists = f => f === file || origExists(f);
  host.getSourceFile = ((get) => (f, lv) => f === file ? ts.createSourceFile(f, text, lv, true, ts.ScriptKind.TSX) : get(f, lv))(host.getSourceFile);
  const prog = ts.createProgram([file], cfg.options, host); const ch = prog.getTypeChecker(); const sf = prog.getSourceFile(file);
  const dep = s => !!s && ((s.getJsDocTags(ch) || []).some(t => t.name === 'deprecated') || (s.declarations || []).some(d => ts.getJSDocTags(d).some(t => t.tagName.text === 'deprecated')));
  const res = {};
  sf.statements.forEach((st, i) => {
    const mod = mods[i]; const ms = ch.getSymbolAtLocation(st.moduleSpecifier);
    if (!ms) { res[mod] = null; return; } // module not resolvable in this version
    const names = {};
    for (const e of ch.getExportsOfModule(ms)) {
      if (e.name === 'default' && mod.startsWith('@react-native-firebase')) { names['default'] = { dep: dep(e) }; continue; }
      const t = e.flags & ts.SymbolFlags.Alias ? ch.getAliasedSymbol(e) : e;
      names[e.name] = { dep: dep(e) || dep(t) };
      if (t.flags & (ts.SymbolFlags.Class | ts.SymbolFlags.Interface)) { // one level of members
        const decl = t.declarations?.[0]; if (!decl) continue;
        const type = t.flags & ts.SymbolFlags.Class ? ch.getTypeOfSymbolAtLocation(t, decl) : ch.getDeclaredTypeOfSymbol(t);
        const inst = t.flags & ts.SymbolFlags.Class ? ch.getDeclaredTypeOfSymbol(t) : type;
        for (const m of [...ch.getPropertiesOfType(inst), ...(t.flags & ts.SymbolFlags.Class ? ch.getPropertiesOfType(type) : [])]) {
          if (m.name.startsWith('_') || m.name === 'prototype') continue;
          names[`${e.name}.${m.name}`] = { dep: dep(m) };
        }
      }
    }
    res[mod] = names;
  });
  return res;
}

const cache = new Map();
// public JS/TS names per family (top-level exports and members), used by candidates.mjs to tell JS APIs from native ones
function writeSurfaceNames() {
  const fams = {};
  for (const [fam, pre, post, mods] of PAIRS) {
    const f = { 'rn-legacy-to-strict': 'rn' }[fam] || fam; fams[f] ||= new Set();
    for (const sb of [pre, post]) for (const names of Object.values(surf(sb, mods))) for (const n of Object.keys(names || {})) n.split('.').forEach(x => fams[f].add(x));
  }
  fs.writeFileSync(path.join(ROOT, 'out', 'surface_names.json'), JSON.stringify(Object.fromEntries(Object.entries(fams).map(([k, v]) => [k, [...v].sort()]))) + '\n');
}
const surf = (sb, mods) => { const k = sb + '|' + mods.join(','); if (!cache.has(k)) cache.set(k, surface(sb, mods)); return cache.get(k); };
const diffs = [];
for (const [fam, pre, post, mods] of PAIRS) {
  const a = surf(pre, mods), b = surf(post, mods);
  for (const mod of mods) {
    if (a[mod] && !b[mod]) { diffs.push({ fam, pre, post, mod, name: '*', change: 'module-removed' }); continue; }
    if (!a[mod] && b[mod]) { diffs.push({ fam, pre, post, mod, name: '*', change: 'module-added' }); continue; }
    if (!a[mod]) continue;
    for (const [n, x] of Object.entries(a[mod])) {
      if (!b[mod][n]) diffs.push({ fam, pre, post, mod, name: n, change: 'removed', was_deprecated: x.dep });
      else if (!x.dep && b[mod][n].dep) diffs.push({ fam, pre, post, mod, name: n, change: 'deprecated' });
    }
    for (const n of Object.keys(b[mod])) if (!a[mod][n]) diffs.push({ fam, pre, post, mod, name: n, change: 'added' });
  }
}

// match against records: a diff is covered if its export (or member) name appears in a record's old/new text of the same family
const famOf = { rn: 'rn', 'rn-legacy-to-strict': 'rn', expo: 'expo', firebase: 'firebase', rnfb: 'rnfb' };
const covered = d => {
  const leaf = d.name.split('.').pop(), head = d.name.split('.')[0];
  return RECORDS.some(r => r.family === famOf[d.fam] && [r.old, r.new, r.note].some(s => s && (s.includes(d.name) || (leaf.length > 3 && new RegExp(`\\b${leaf}\\b`).test(s) && (head === leaf || s.includes(head) || true)))));
};
for (const d of diffs) d.covered = d.change === 'added' ? null : covered(d);
writeSurfaceNames();
fs.writeFileSync(path.join(ROOT, 'out', 'apidiff.json'), JSON.stringify(diffs, null, 1) + '\n');

const key = d => `${d.fam} ${d.pre}->${d.post}`;
const groups = {};
for (const d of diffs.filter(d => d.change !== 'added')) { const k = key(d); groups[k] ||= { removed: 0, deprecated: 0, module_removed: 0, covered: 0 }; groups[k][d.change.replace('-', '_')]++; if (d.covered) groups[k].covered++; }
console.table(groups);
