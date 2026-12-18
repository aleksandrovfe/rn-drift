// Step 4: check every change record against real typings.
// old snippet: must compile before the change; after it -> error (removed/signature) or @deprecated or nothing (runtime-only).
// new snippet: must compile after the change; before it -> error means the new API is new in that version.
// Output: out/probe.json  { id: { old_pre, old_post, new_pre, new_post, verdict, agrees } }
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { RECORDS } from './records.mjs';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const ROOT = path.dirname(new URL(import.meta.url).pathname);
const PROBE = path.join(ROOT, 'raw', 'probe');
const IGNORE = new Set([7006, 7031, 7034, 7005, 7053, 7041]); // implicit any noise (same as grader)

const services = new Map();
function service(sb) {
  if (services.has(sb)) return services.get(sb);
  const dir = path.join(PROBE, sb);
  if (!fs.existsSync(path.join(dir, 'tsconfig.json'))) throw new Error(`no probe sandbox ${sb}: run changes/probe-setup.sh`);
  const cfg = ts.parseJsonConfigFileContent(ts.readConfigFile(dir + '/tsconfig.json', ts.sys.readFile).config, ts.sys, dir);
  const st = { file: path.join(dir, 'snippet.tsx'), text: '', ver: 0 };
  const host = {
    getScriptFileNames: () => [st.file], getScriptVersion: f => (f === st.file ? String(st.ver) : '0'),
    getScriptSnapshot: f => (f === st.file ? ts.ScriptSnapshot.fromString(st.text) : fs.existsSync(f) ? ts.ScriptSnapshot.fromString(fs.readFileSync(f, 'utf8')) : undefined),
    getCurrentDirectory: () => dir, getCompilationSettings: () => cfg.options, getDefaultLibFileName: o => ts.getDefaultLibFilePath(o),
    fileExists: ts.sys.fileExists, readFile: ts.sys.readFile, readDirectory: ts.sys.readDirectory, directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories, realpath: ts.sys.realpath,
  };
  st.ls = ts.createLanguageService(host, ts.createDocumentRegistry());
  services.set(sb, st); return st;
}
const short = d => `TS${d.code}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ').replace(/"\/[^"]*node_modules\//g, '"').slice(0, 140)}`;
function deprecatedUses(st) { // suggestion diagnostics + object-literal / JSX props (TS does not report those)
  const out = st.ls.getSuggestionDiagnostics(st.file).filter(d => d.reportsDeprecated).map(d => ts.flattenDiagnosticMessageText(d.messageText, ' '));
  const prog = st.ls.getProgram(), ch = prog.getTypeChecker(), sf = prog.getSourceFile(st.file);
  const isDep = s => s && (s.getJsDocTags(ch) || []).some(t => t.name === 'deprecated');
  (function walk(n) {
    let prop;
    if ((ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n)) && ts.isObjectLiteralExpression(n.parent)) {
      const ct = ch.getContextualType(n.parent), name = n.name.getText(sf);
      for (const t of ct ? (ct.isUnion() ? ct.types : [ct]) : []) prop ||= (ch.getAwaitedType(t) || t).getProperty(name);
    } else if (ts.isJsxAttribute(n)) prop = ch.getSymbolAtLocation(n.name);
    if (isDep(prop)) out.push(`'${prop.name}' is deprecated (prop)`);
    ts.forEachChild(n, walk);
  })(sf);
  return [...new Set(out)];
}
export function compile(sb, code) {
  const st = service(sb); st.text = code; st.ver++;
  const syn = st.ls.getSyntacticDiagnostics(st.file);
  const sem = st.ls.getSemanticDiagnostics(st.file).filter(d => !IGNORE.has(d.code));
  const errors = [...syn, ...sem].map(short);
  return { errors, deprecated: errors.length ? [] : deprecatedUses(st) };
}
// TS7016 alone = the module exists but ships no types (counts as present, not as an error)
const state = r => !r ? null : r.errors.length && !r.errors.every(e => e.startsWith('TS7016')) ? 'error' : r.deprecated.length ? 'deprecated' : 'clean';

export function probeRecord(rec) {
  const p = rec.probe; const res = {};
  if (rec.files) { // file-level change (config subpaths)
    const ex = sb => fs.existsSync(path.join(PROBE, sb, rec.files.path));
    res.file_pre = ex(rec.files.pre); res.file_post = ex(rec.files.post);
    res.verdict = res.file_pre && !res.file_post ? 'file-removed' : res.file_pre === res.file_post ? 'file-unchanged' : 'file-added';
    res.agrees = res.verdict === 'file-removed';
    return res;
  }
  if (!p || (!p.old && !p.new)) return { verdict: 'not-probed' };
  if (p.old) { res.old_pre = compile(p.pre, p.old); if (p.mid) res.old_mid = compile(p.mid, p.old); res.old_post = compile(p.post, p.old); }
  if (p.new) { res.new_pre = compile(p.pre, p.new); res.new_post = compile(p.post, p.new); }
  const op = state(res.old_pre), oq = state(res.old_post), np = state(res.new_pre), nq = state(res.new_post);
  // what the typings say happened to the old API between pre and post
  let v;
  if (p.old && op === 'error') v = 'bad-old-snippet';
  else if (p.new && nq === 'error') v = 'bad-new-snippet';
  else if (p.old) v = oq === 'error' ? (rec.kind === 'signature' ? 'signature-break' : 'removed-in-types') : oq === 'deprecated' ? 'deprecated-in-types' : 'unchanged-in-types';
  else v = np === 'error' ? 'new-api-added' : 'new-api-existed';
  if (p.mid && res.old_mid) res.mid = state(res.old_mid);
  res.verdict = v;
  res.new_is_new = p.new ? np === 'error' : null;
  const claim = { removed: ['removed-in-types'], renamed: ['removed-in-types', 'deprecated-in-types'], deprecated: ['deprecated-in-types', 'unchanged-in-types'],
    signature: ['signature-break', 'unchanged-in-types'], behavior: ['removed-in-types', 'unchanged-in-types'] }[rec.kind] || [];
  res.agrees = claim.includes(v) || (v === 'new-api-added' && !!rec.new_in);
  return res;
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const only = process.argv[2];
  const out = {};
  for (const rec of RECORDS.filter(r => !only || r.id.includes(only))) {
    if (rec.track !== 'code' && !rec.files) continue;
    const r = probeRecord(rec); out[rec.id] = r;
    const errs = x => x ? (x.errors[0] || x.deprecated[0] || 'clean').slice(0, 110) : '-';
    console.log(`${r.agrees ? 'OK ' : '!! '}${rec.id.padEnd(44)} ${String(r.verdict).padEnd(20)} new_is_new=${r.new_is_new ?? '-'}${r.mid ? ' mid=' + r.mid : ''}`);
    if (!r.agrees && r.verdict !== 'not-probed') console.log(`     old@pre: ${errs(r.old_pre)}\n     old@post: ${errs(r.old_post)}\n     new@pre: ${errs(r.new_pre)}\n     new@post: ${errs(r.new_post)}`);
  }
  if (!only) fs.writeFileSync(path.join(ROOT, 'out', 'probe.json'), JSON.stringify(out, null, 1) + '\n');
}
