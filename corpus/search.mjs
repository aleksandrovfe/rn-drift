#!/usr/bin/env node
// Dense top-k over the corpus, optionally filtered by source / version (the "RAG + version filter" condition).
//   VOYAGE_API_KEY=... node corpus/search.mjs "how to get md5 of a file" [--k 5] [--source expo] [--version 58]
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { D, MODEL, voyage } from './embed.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const DIR = join(ROOT, 'out', 'emb', MODEL);

export function loadIndex() {
  const chunks = readFileSync(join(ROOT, 'out', 'chunks.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const vectors = new Float32Array(readFileSync(join(DIR, 'vectors.f32')).buffer.slice(0));
  const rows = new Uint32Array(readFileSync(join(DIR, 'rows.u32')).buffer.slice(0));
  if (rows.length !== chunks.length) throw new Error('rows.u32 does not match chunks.jsonl: re-run embed.mjs');
  return { chunks, vectors, rows };
}

// Voyage vectors are unit-normalized: dot product = cosine
export function topK({ chunks, vectors, rows }, q, { k = 5, filter = () => true } = {}) {
  const scores = new Float32Array(vectors.length / D);
  for (let r = 0; r < scores.length; r++) { let s = 0; const o = r * D; for (let i = 0; i < D; i++) s += vectors[o + i] * q[i]; scores[r] = s; }
  const hits = [];
  chunks.forEach((c, i) => { if (filter(c)) hits.push({ i, score: scores[rows[i]] }); });
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, k).map((h) => ({ ...chunks[h.i], score: h.score }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2);
  const opt = (n) => { const i = a.indexOf(`--${n}`); return i >= 0 ? a.splice(i, 2)[1] : undefined; };
  const k = Number(opt('k') || 5); const source = opt('source'); const version = opt('version');
  const query = a.join(' ');
  if (!query) { console.error('usage: node corpus/search.mjs "<query>" [--k 5] [--source expo] [--version 58]'); process.exit(2); }
  const index = loadIndex();
  const { vectors: [q] } = await voyage([query], 'query');
  const res = topK(index, q, { k, filter: (c) => (!source || c.source === source) && (!version || c.version === version) });
  for (const r of res) console.log(`${r.score.toFixed(3)}  ${r.source}@${r.version}  ${r.title}${r.section ? ' › ' + r.section : ''}\n        ${r.url}`);
}
