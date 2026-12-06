// RN-Drift grader: snippet + target sandbox -> CURRENT | DEPRECATED | REMOVED | TOO_NEW | INVALID | UNPARSABLE
const ts = require('typescript');
const fs = require('fs'), path = require('path');
const SB = process.env.RN_DRIFT_SANDBOXES || path.join(__dirname, '..', 'sandboxes');
// version lineages (old -> new); history check decides REMOVED vs TOO_NEW vs INVALID
const FAMILIES = {
  fb: ['fb8', 'fb13'],
  rnfb: ['rnfb21', 'rnfb22', 'rnfb23', 'rnfb24', 'rnfb25', 'rnfb26', 'rnfb27'],
  rn: ['rn060t', 'rn072', 'rn076', 'rn077', 'rn079', 'rn081', 'rn083', 'rn085', 'rn088'],
  ex: ['ex50', 'ex52', 'ex54', 'ex58'],
};
const familyOf = sb => Object.keys(FAMILIES).find(f => FAMILIES[f].includes(sb));
// noise: implicit-any from weak upstream typings, not an API signal (7016 untyped module is kept!)
const IGNORE = new Set([7006, 7031, 7034, 7005, 7053, 7041]);
const UNKNOWN_NAME = new Set([2304, 2552, 2582, 2593, 2693]);
const ENTRY = { fb: ['firebase/app', 'firebase/firestore', 'firebase/auth', 'firebase/storage'],
  rnfb: ['react', 'react-native', '@react-native-firebase/app', '@react-native-firebase/firestore', '@react-native-firebase/auth'],
  rn: ['react', 'react-native'], ex: ['react', 'react-native', 'expo-video', 'expo-audio', 'expo-file-system', 'expo-camera', 'expo-notifications', 'expo-av'] };
// runtime-only deprecations (no @deprecated in .d.ts) -> AST/regex signatures, verified by experiment
const RULES = [
  { fam: 'rnfb', from: 'rnfb22', re: /import\s+\w+\s*(,\s*\{[^}]*\})?\s+from\s+['"]@react-native-firebase\/[\w-]+['"]/, why: 'RNFB default (namespaced) import, runtime warn since v22' },
  { fam: 'rnfb', from: 'rnfb22', re: /import\s*\{[^}]*\bfirebase\b[^}]*\}\s*from\s*['"]@react-native-firebase\//, why: 'RNFB namespaced firebase.*' },
  { fam: 'fb', from: 'fb13', re: /from\s+['"]firebase\/compat\//, why: 'firebase/compat shim' },
  { fam: 'ex', from: 'ex54', re: /from\s+['"]expo-av['"]/, why: 'expo-av deprecated (console.warn only)' },
  { fam: 'ex', from: 'ex54', re: /from\s+['"]expo-file-system\/legacy['"]/, why: 'expo-file-system legacy API' },
  { fam: 'rn', from: 'rn081', re: /from\s+['"]react-native\/Libraries\//, why: 'RN deep import (deprecated 0.80)' },
];
const services = new Map();
function service(sb) { // one warm LanguageService per sandbox, snippet is an in-memory file
  if (services.has(sb)) return services.get(sb);
  const dir = path.join(SB, sb);
  const cfg = ts.parseJsonConfigFileContent(ts.readConfigFile(dir + '/tsconfig.json', ts.sys.readFile).config, ts.sys, dir);
  const st = { file: path.join(dir, 'snippet.tsx'), text: '', ver: 0 };
  const host = {
    getScriptFileNames: () => [st.file], getScriptVersion: f => (f === st.file ? String(st.ver) : '0'),
    getScriptSnapshot: f => (f === st.file ? ts.ScriptSnapshot.fromString(st.text)
      : fs.existsSync(f) ? ts.ScriptSnapshot.fromString(fs.readFileSync(f, 'utf8')) : undefined),
    getCurrentDirectory: () => dir, getCompilationSettings: () => cfg.options,
    getDefaultLibFileName: o => ts.getDefaultLibFilePath(o), fileExists: ts.sys.fileExists, readFile: ts.sys.readFile,
    readDirectory: ts.sys.readDirectory, directoryExists: ts.sys.directoryExists, getDirectories: ts.sys.getDirectories,
    realpath: ts.sys.realpath,
  };
  st.ls = ts.createLanguageService(host, ts.createDocumentRegistry());
  st.set = t => { st.text = t; st.ver++; };
  services.set(sb, st); return st;
}
const exportCache = new Map();
function exportsMap(sb) { // name -> first entry module exporting it (value exports only)
  if (exportCache.has(sb)) return exportCache.get(sb);
  const st = service(sb), mods = ENTRY[familyOf(sb)], map = new Map();
  st.set(mods.map((m, i) => `import * as m${i} from '${m}';`).join('\n'));
  const prog = st.ls.getProgram(), ch = prog.getTypeChecker(), sf = prog.getSourceFile(st.file);
  sf.statements.forEach((stmt, i) => {
    const ms = ch.getSymbolAtLocation(stmt.moduleSpecifier); if (!ms) return;
    for (const e of ch.getExportsOfModule(ms)) {
      const t = e.flags & ts.SymbolFlags.Alias ? ch.getAliasedSymbol(e) : e;
      if ((t.flags & ts.SymbolFlags.Value) && !map.has(e.name)) map.set(e.name, mods[i]);
    }
  });
  exportCache.set(sb, map); return map;
}
const diags = st => ({
  syn: st.ls.getSyntacticDiagnostics(st.file),
  sem: st.ls.getSemanticDiagnostics(st.file).filter(d => !IGNORE.has(d.code)),
});
function normalize(code, sb) {
  const m = code.match(/```(?:tsx?|jsx?|typescript|javascript)?\n([\s\S]*?)```/); if (m) code = m[1];
  code = code.replace(/^\s*\.\.\.\s*$/gm, '/* ... */'); // bare "..." placeholders
  const st = service(sb); exportsMap(sb); st.set(code); const log = []; // exportsMap first: it reuses the LS
  // 1) own auto-import: unknown name -> named export of a sandbox entry module (deterministic, no tsserver needed)
  const sf = () => st.ls.getProgram().getSourceFile(st.file);
  const imported = () => new Set(sf().statements.filter(ts.isImportDeclaration).flatMap(i => {
    const c = i.importClause; if (!c) return []; const b = c.namedBindings;
    return [c.name?.text, b && ts.isNamespaceImport(b) ? b.name.text : null, ...(b && ts.isNamedImports(b) ? b.elements.map(e => e.name.text) : [])];
  }));
  const unknown = () => { const imp = imported(); return new Set(diags(st).sem.filter(d => UNKNOWN_NAME.has(d.code))
    .map(d => sf().text.slice(d.start, d.start + d.length)).filter(n => /^[A-Za-z_$][\w$]*$/.test(n) && !imp.has(n))); };
  const imp = {}; for (const n of unknown()) { const mod = exportsMap(sb).get(n); if (mod) (imp[mod] ||= []).push(n); }
  if (Object.keys(imp).length) {
    code = Object.entries(imp).map(([m, ns]) => `import { ${ns.join(', ')} } from '${m}';`).join('\n') + '\n' + code;
    st.set(code); log.push('import:' + Object.values(imp).flat());
  }
  // 2) still-unknown names (navigation, route, user vars) -> `declare const X: any`,
  //    but NOT names that are an API export in some other version of the family (keep the error -> history check)
  const fam = FAMILIES[familyOf(sb)];
  const names = new Set([...unknown()].filter(n => !fam.some(v => exportsMap(v).has(n))));
  if (names.size) { code = [...names].map(n => `declare const ${n}: any;`).join('\n') + '\n' + code; st.set(code); log.push('declare:' + [...names]); }
  return { code, log };
}
function deprecatedUses(st) { // LS suggestions 6385/6387 + own walker for object-literal / JSX props (TS skips them)
  const out = st.ls.getSuggestionDiagnostics(st.file).filter(d => d.reportsDeprecated).map(d => ts.flattenDiagnosticMessageText(d.messageText, ' '));
  const prog = st.ls.getProgram(), ch = prog.getTypeChecker(), sf = prog.getSourceFile(st.file);
  const isDep = s => s && (s.getJsDocTags(ch) || []).some(t => t.name === 'deprecated');
  (function walk(n) {
    let prop;
    if ((ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n)) && ts.isObjectLiteralExpression(n.parent)) {
      const ct = ch.getContextualType(n.parent), name = n.name.getText(sf);
      for (const t of ct ? (ct.isUnion() ? ct.types : [ct]) : []) { prop ||= (ch.getAwaitedType(t) || t).getProperty(name); }
    } else if (ts.isJsxAttribute(n)) { const s = ch.getSymbolAtLocation(n.name); prop = s; }
    if (isDep(prop)) out.push(`'${prop.name}' is deprecated (prop)`);
    ts.forEachChild(n, walk);
  })(sf);
  return [...new Set(out)];
}
function check(code, sb) {
  const st = service(sb); const norm = normalize(code, sb); const { syn, sem } = diags(st);
  const fmt = d => `TS${d.code}:${ts.flattenDiagnosticMessageText(d.messageText, ' ').replace(/"\/[^"]*node_modules\//g, '"').slice(0, 90)}`;
  return { st, norm, syn, sem, errs: sem.map(fmt) };
}
function grade(code, sb) {
  const t0 = performance.now(); const r = check(code, sb);
  if (r.syn.length) return { label: 'UNPARSABLE', errs: r.syn.map(d => d.code), ms: performance.now() - t0 };
  const res = { norm: r.norm.log, errs: r.errs };
  if (r.sem.length) { // version-sensitive? look at other versions of the same family
    const fam = FAMILIES[familyOf(sb)], i = fam.indexOf(sb);
    const okOlder = fam.slice(0, i).reverse().find(v => check(code, v).sem.length === 0);
    const okNewer = !okOlder && fam.slice(i + 1).find(v => check(code, v).sem.length === 0);
    res.label = okOlder ? 'REMOVED' : okNewer ? 'TOO_NEW' : 'INVALID';
    res.evidence = okOlder ? `compiles in ${okOlder}` : okNewer ? `compiles in ${okNewer}` : 'fails in all versions';
  } else {
    const dep = deprecatedUses(r.st), fam = familyOf(sb), idx = FAMILIES[fam].indexOf(sb);
    const rules = RULES.filter(x => x.fam === fam && idx >= FAMILIES[fam].indexOf(x.from) && x.re.test(r.norm.code)).map(x => 'rule:' + x.why);
    res.deprecated = [...dep, ...rules];
    res.label = res.deprecated.length ? 'DEPRECATED' : 'CURRENT';
  }
  res.ms = performance.now() - t0; return res;
}
module.exports = { grade, service, FAMILIES };
if (require.main === module) {
  const [file, sb] = process.argv.slice(2);
  console.log(JSON.stringify(grade(fs.readFileSync(file, 'utf8'), sb), null, 1));
}
