// Step 5: assemble the change dataset.
// records.mjs (hand-curated) + items.jsonl (dates, evidence) + probe.json (typings check) + corpus chunks (is it in the docs?)
// Output: out/changes_v0.jsonl, out/summary.json. Fails if a pool bullet is neither used nor dropped with a reason.
import fs from 'node:fs';
import path from 'node:path';
import { RECORDS } from './records.mjs';
import { DROPPED } from './pool_decisions.mjs';
import { HELD_OUT_FROM } from './candidates.mjs';

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const rd = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const items = new Map(rd('out/items.jsonl').trim().split('\n').map(l => { const r = JSON.parse(l); return [r.id, r]; }));
const pool = rd('out/pool.jsonl').trim().split('\n').map(JSON.parse);
const probe = JSON.parse(rd('out/probe.json'));

// ---- every pool bullet accounted for
const used = new Set(RECORDS.flatMap(r => r.src));
const dropped = new Map(Object.entries(DROPPED).flatMap(([why, ids]) => ids.map(id => [id, why])));
const orphan = pool.filter(p => !used.has(p.id) && !dropped.has(p.id)).map(p => p.id);
// src kinds: changelog item id | rnfb-migrating-to-vNN#anchor | typings:<pre>..<post> (found by apidiff.mjs, no changelog line)
const unknownSrc = [...used].filter(id => !id.startsWith('rnfb-migrating-to-') && !/^typings:\w+\.\.\w+$/.test(id) && !items.has(id));
const dupIds = RECORDS.map(r => r.id).filter((id, i, a) => a.indexOf(id) !== i);
if (orphan.length || unknownSrc.length || dupIds.length) { console.error({ orphan, unknownSrc, dupIds }); process.exit(1); }

// ---- dates and split
const RNFB_DOC = { 26: '2026-07-29', 27: '2026-10-19' }; // release of the version the migration guide belongs to
const docRef = id => { const m = id.match(/^rnfb-migrating-to-v(\d+)#(.*)$/); return m && { v: m[1], anchor: m[2] }; };
function dates(rec) {
  const srcItems = rec.src.map(id => items.get(id)).filter(Boolean);
  const changeDays = srcItems.map(i => i.change_date).filter(Boolean);
  const relDays = srcItems.map(i => i.release_date || i.sdk_release_date).filter(Boolean);
  for (const id of rec.src) { const d = docRef(id); if (d) relDays.push(RNFB_DOC[d.v]); }
  // the change counts as public at its EARLIEST upstream commit among the sources that describe the final state
  const primary = srcItems.filter(i => !/deprecat/i.test(i.section || '') || rec.kind === 'deprecated');
  const change_date = rec.dates?.change_date || (primary.length ? primary : srcItems).map(i => i.change_date).filter(Boolean).sort()[0] || null;
  if (rec.dates?.release_date) relDays.push(rec.dates.release_date); // typings-only records: release of the first version without the API
  const release_date = relDays.sort().at(-1) || null;
  const basis = change_date || release_date;
  return { change_date, release_date, date_basis: change_date ? 'upstream commit' : 'release', split: basis >= HELD_OUT_FROM ? 'held_out' : (release_date || '') >= HELD_OUT_FROM ? 'gray' : 'seen' };
}
const evidence = rec => rec.src.map(id => {
  const d = docRef(id); if (d) return { type: 'migration-guide', url: `https://rnfirebase.io/migrating-to-v${d.v}`, ref: id };
  if (id.startsWith('typings:')) return { type: 'typings-diff', url: null, ref: id };
  const i = items.get(id); return { type: 'changelog', url: i.url, ref: id, version: i.version, commit: i.commit || null, pr: i.pr || null };
});

// ---- docs check: is the change answerable from the versioned docs of the version it landed in?
const chunks = rd('../corpus/out/chunks.jsonl').trim().split('\n').map(JSON.parse);
const target = rec => rec.removed_in || rec.deprecated_in || rec.new_in;
function docVersions(rec) {
  const v = target(rec);
  if (rec.family === 'rn') return [['rn', v]];
  if (rec.family === 'expo') return [['expo', v], ['expo', 'current']];
  if (rec.family === 'rnfb') return [['rnfb', v]];
  return [['firebase-ref', v.split('.')[0]], ['firebase-guides', 'current']];
}
const STOP = new Set(['Promise', 'string', 'boolean', 'number', 'import', 'export', 'React', 'react-native', 'firebase', 'expo-router', 'default', 'options', 'params', 'state']);
const terms = s => [...new Set((s || '').match(/@?[A-Za-z_$][\w$-]*(?:[./][A-Za-z_$][\w$-]*)*/g) || [])]
  .filter(t => t.length >= 6 && !STOP.has(t) && (/[A-Z_./]/.test(t.slice(1)) || t.includes('/')))
  .map(t => t.replace(/\.$/, ''));
const CHANGE_WORDS = /deprecat|removed|no longer|instead|replac|migrat|renamed/i;
function docsCheck(rec) {
  const vs = docVersions(rec);
  const pool = chunks.filter(c => vs.some(([s, v]) => c.source === s && c.version === v));
  const newT = terms(rec.new), oldT = terms(rec.old).filter(t => !newT.includes(t));
  const hit = ts => pool.filter(c => ts.some(t => c.text.includes(t)));
  const newHits = hit(newT), oldHits = hit(oldT);
  const changeHits = oldHits.filter(c => CHANGE_WORDS.test(c.text));
  const status = changeHits.length ? 'change-documented' : newHits.length ? 'new-api-documented' : oldHits.length ? 'old-api-only' : 'absent';
  return { status, doc_versions: vs.map(x => x.join('@')), new_terms: newT, old_terms: oldT,
    new_hits: newHits.length, old_hits: oldHits.length, change_hits: changeHits.length,
    top_url: (changeHits[0] || newHits[0] || oldHits[0])?.url || null };
}

// ---- grader signal from the typings check
function graderSignal(rec, p) {
  if (rec.track !== 'code') return rec.files ? 'file' : 'none';
  const v = p?.verdict;
  if (v === 'removed-in-types' || v === 'signature-break') return 'types:error';
  if (v === 'deprecated-in-types') return 'types:deprecated';
  if (v === 'unchanged-in-types') return 'rule-needed';
  if (v === 'new-api-added') return 'types:new-only';
  return 'unverified';
}

const out = RECORDS.map(rec => {
  const p = probe[rec.id];
  const { probe: _p, files: _f, ...rest } = rec;
  return {
    ...rest, ...dates(rec), evidence: evidence(rec),
    types_check: p ? { verdict: p.verdict, agrees_with_changelog: p.agrees ?? null, new_api_is_new: p.new_is_new ?? null, mid: p.mid || null,
      old_post: p.old_post ? (p.old_post.errors[0] || p.old_post.deprecated[0] || 'clean') : null,
      sandboxes: rec.probe ? [rec.probe.pre, rec.probe.mid, rec.probe.post].filter(Boolean) : rec.files ? [rec.files.pre, rec.files.post] : [] } : null,
    grader_signal: graderSignal(rec, p),
    docs: docsCheck(rec),
    snippets: rec.probe && (rec.probe.old || rec.probe.new) ? { old: rec.probe.old || null, new: rec.probe.new || null } : null,
  };
});
fs.writeFileSync(path.join(ROOT, 'out', 'changes_v0.jsonl'), out.map(r => JSON.stringify(r)).join('\n') + '\n');

// ---- summary
const count = (arr, f) => arr.reduce((m, r) => { const k = f(r); m[k] = (m[k] || 0) + 1; return m; }, {});
const patterns = new Set(out.map(r => r.pattern || r.id));
const summary = {
  pool: pool.length, used_bullets: [...used].filter(id => items.has(id) && pool.some(p => p.id === id)).length,
  dropped: count([...dropped.entries()], ([, why]) => why),
  records: out.length, distinct_patterns: patterns.size,
  by_family: count(out, r => r.family), by_track: count(out, r => r.track), by_split: count(out, r => r.split),
  by_split_track: count(out, r => `${r.split}/${r.track}`),
  code_held_out_patterns: new Set(out.filter(r => r.track === 'code' && r.split === 'held_out').map(r => r.pattern || r.id)).size,
  types_verdict: count(out.filter(r => r.types_check), r => r.types_check.verdict),
  grader_signal: count(out, r => r.grader_signal), docs: count(out, r => r.docs.status),
  disagreements: out.filter(r => r.types_check && r.types_check.agrees_with_changelog === false).map(r => `${r.id}: ${r.types_check.verdict}`),
};
fs.writeFileSync(path.join(ROOT, 'out', 'summary.json'), JSON.stringify(summary, null, 1) + '\n');
console.log(JSON.stringify(summary, null, 1));
