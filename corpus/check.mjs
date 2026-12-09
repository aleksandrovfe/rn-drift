#!/usr/bin/env node
// Quality checks on corpus/out/chunks.jsonl. Exit 1 on hard failures.
//   node corpus/check.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const chunks = readFileSync(join(ROOT, 'out', 'chunks.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const fail = []; const info = [];

// prose = text outside fenced code and inline code; an unclosed fence (chunk cut inside code) counts as code to the end
function prose(t) {
  let out = '', inCode = false;
  for (const line of t.split('\n')) {
    if (/^\s*(?:>\s*)?(```|~~~)/.test(line)) { inCode = !inCode; continue; }
    if (!inCode) out += line.replace(/`[^`]*`/g, '') + '\n';
  }
  return out;
}
// JSX tag not preceded by an identifier (excludes TS generics such as Listener<Measurement>)
const residue = { jsx: /(?<![\w.$\]])<\/?[A-Z][\w.]*(\s[^>]*)?\/?>/, html: /<\/?(div|span|img|br|a|b|i|p|table|tr|td|var|kbd|details|summary)\b[^>]*>/i,
  mdlink: /\]\((https?:|\.{0,2}\/)[^)]*\)/, import: /^\s*import\s+(?:[\w*{][^'"]*\sfrom\s+)?['"][^'"]+['"];?\s*$/m, devsite: /\{%.*%\}/, fm: /^---\n[\s\S]*?\n---/ };
for (const [name, re] of Object.entries(residue)) {
  const hits = chunks.filter((c) => re.test(prose(c.text)));
  (hits.length > chunks.length * 0.002 ? fail : info).push(`${name} residue: ${hits.length} chunks` + (hits.length ? ` e.g. ${hits.slice(0, 3).map((c) => c.id).join(', ')}` : ''));
}
const req = ['id', 'source', 'version', 'doc_path', 'url', 'title', 'text', 'doc_sha256', 'sha256', 'license'];
const missing = chunks.filter((c) => req.some((k) => !c[k]));
if (missing.length) fail.push(`missing required fields: ${missing.length}`);
const noProv = chunks.filter((c) => !c.git_sha && !c.fetched_at);
if (noProv.length) fail.push(`no provenance (git_sha/fetched_at): ${noProv.length}`);
const ids = new Set(); const dup = chunks.filter((c) => ids.has(c.id) || !ids.add(c.id));
if (dup.length) fail.push(`duplicate ids: ${dup.length}`);
const long = chunks.filter((c) => c.text.length > 2000);
if (long.length) fail.push(`chunks over 2000 chars: ${long.length}`);
// renderer fallback: an alias rendered as bare `unknown` means a TypeDoc node kind was not handled
const unknown = chunks.filter((c) => /^type \w+(<[^>]*>)? = unknown$/m.test(c.text));
if (unknown.length) fail.push(`TypeDoc aliases rendered as unknown: ${unknown.length} e.g. ${unknown.slice(0, 3).map((c) => c.id).join(', ')}`);
// Version facts. Each must hold, or a pin / path / parser is wrong. "indep" = known from release notes / npm
// before this corpus existed (DESIGN.md, 30.11); the others were observed here and guard against regressions.
const docs = readFileSync(join(ROOT, 'out', 'docs.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const vDoc = (src, re) => [...new Set(docs.filter((d) => d.source === src && re.test(d.doc_path)).map((d) => d.version))].sort().join(' ');
const vTxt = (src, re) => [...new Set(chunks.filter((c) => c.source === src && re.test(c.text)).map((c) => c.version))].sort().join(' ');
const FACTS = [
  ['indep: expo-av docs removed in SDK 55', vDoc('expo', /^sdk\/(av|audio-av|video-av)\.mdx$/), '52 53 54'],
  ['indep: File.md5 deprecated for digest() in SDK 58', vTxt('expo', /file\.md5[\s\S]{0,40}\*\*Deprecated/), '58'],
  ['indep: InteractionManager removed in RN 0.87', vDoc('rn', /^interactionmanager\.md$/), '0.77 0.78 0.79 0.80 0.81 0.82 0.83 0.84 0.85 0.86'],
  ['indep: SafeAreaView deprecated since RN 0.81', vTxt('rn', /SafeAreaView[\s\S]{0,300}deprecated|deprecated[\s\S]{0,300}SafeAreaView/i), '0.81 0.82 0.83 0.84 0.85 0.86 0.87 0.88 0.89'],
  ['indep: RNFB migrating-to-v26 exists from v26', vDoc('rnfb', /^migrating-to-v26/), '26 27'],
  ['indep: Firebase VertexAIBackend gone in v13', vDoc('firebase-ref', /^ai\.vertexaibackend\.md$/), '11 12'],
  ['observed: AgentPlatformBackend already in firebase 12.19', vDoc('firebase-ref', /^ai\.agentplatformbackend\.md$/), '12 13'],
  ['observed: v8 namespaced reference is its own version', vTxt('firebase-guides', /firebase\.firestore\(\)/), '8 current'],
];
for (const [name, got, want] of FACTS) (got === want ? info : fail).push(`fact ${got === want ? 'ok ' : 'BAD'} ${name}: ${got}${got === want ? '' : ` (want ${want})`}`);
const unbalanced = chunks.filter((c) => (c.text.match(/^\s*(?:>\s*)?(```|~~~)/gm) || []).length % 2);
info.push(`chunks with an odd number of fence lines: ${unbalanced.length}${unbalanced.length ? ' e.g. ' + unbalanced.slice(0, 3).map((c) => c.id).join(', ') : ''}`);
if (unbalanced.length > chunks.length * 0.001) fail.push(`too many chunks with unbalanced code fences: ${unbalanced.length}`);

const by = {}; for (const c of chunks) { const k = `${c.source}@${c.version}`; by[k] = (by[k] || 0) + 1; }
info.push(`versions: ${Object.keys(by).length}`);
console.log(info.join('\n'));
if (fail.length) { console.log('FAIL\n- ' + fail.join('\n- ')); process.exit(1); }
console.log('OK');
