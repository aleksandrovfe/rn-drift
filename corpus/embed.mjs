#!/usr/bin/env node
// Embeds corpus/out/chunks.jsonl with Voyage (same model as rn-docs-assistant).
//   VOYAGE_API_KEY=... node corpus/embed.mjs [--dry]
// Identical texts across versions are embedded once: the cache is keyed by sha256 of the embedded
// string, so re-running after a rebuild only pays for new or changed chunks.
// Output (corpus/out/emb/<model>/):
//   vectors.f32   unique vectors, row-major float32 [n_unique x D]
//   keys.json     sha256 per row (cache key)
//   rows.u32      row index for every chunk, in chunks.jsonl order
//   meta.json     model, dim, counts, tokens, chunks_jsonl_sha256
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
export const MODEL = 'voyage-4-lite';
export const D = 1024;
const DIR = join(ROOT, 'out', 'emb', MODEL);
const BATCH = 128;
const BATCH_CHARS = 240_000; // stay far below the per-request token limit
const DRY = process.argv.includes('--dry');

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
// what gets embedded: page title + section breadcrumb + text. The version is deliberately NOT included.
export const embedText = (c) => `${c.title}${c.section ? ' › ' + c.section : ''}\n\n${c.text}`;

export async function voyage(texts, inputType) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch('https://api.voyageai.com/v1/embeddings', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.VOYAGE_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: texts, model: MODEL, input_type: inputType }),
      signal: AbortSignal.timeout(120_000),
    }).catch((e) => ({ ok: false, status: -1, text: async () => String(e) }));
    if (res.status === 429 || res.status >= 500 || res.status === -1) {
      const wait = 2 ** attempt * 1000 + Math.random() * 500;
      console.log(`  ${res.status}, retry in ${Math.round(wait)} ms`);
      await new Promise((r) => setTimeout(r, wait));
      continue;
    }
    if (!res.ok) throw new Error(`voyage ${res.status}: ${await res.text()}`);
    const json = await res.json();
    const data = json.data.sort((a, b) => a.index - b.index);
    return { vectors: data.map((d) => d.embedding), tokens: json.usage.total_tokens };
  }
  throw new Error('voyage: 6 attempts failed');
}

async function main() {
  const chunksText = readFileSync(join(ROOT, 'out', 'chunks.jsonl'), 'utf8');
  const chunks = chunksText.trim().split('\n').map((l) => JSON.parse(l));
  const keysOf = chunks.map((c) => sha256(embedText(c)));

  mkdirSync(DIR, { recursive: true });
  const keys = existsSync(join(DIR, 'keys.json')) ? JSON.parse(readFileSync(join(DIR, 'keys.json'), 'utf8')) : [];
  const old = existsSync(join(DIR, 'vectors.f32')) ? new Float32Array(readFileSync(join(DIR, 'vectors.f32')).buffer.slice(0)) : new Float32Array(0);
  if (old.length !== keys.length * D) throw new Error(`cache corrupt: ${old.length / D} vectors vs ${keys.length} keys`);
  const rowOf = new Map(keys.map((k, i) => [k, i]));

  const todo = []; const seen = new Set();
  chunks.forEach((c, i) => { const k = keysOf[i]; if (!rowOf.has(k) && !seen.has(k)) { seen.add(k); todo.push(i); } });
  const chars = todo.reduce((a, i) => a + embedText(chunks[i]).length, 0);
  console.log(`chunks ${chunks.length}, unique texts ${new Set(keysOf).size}, cached ${rowOf.size}, to embed ${todo.length} (~${Math.round(chars / 4 / 1000)}k tokens est.)`);
  if (DRY) return;
  if (todo.length && !process.env.VOYAGE_API_KEY) throw new Error('VOYAGE_API_KEY is not set');

  const fresh = []; let tokens = 0;
  for (let i = 0; i < todo.length;) {
    const batch = []; let size = 0;
    while (i < todo.length && batch.length < BATCH) {
      const t = embedText(chunks[todo[i]]);
      if (batch.length && size + t.length > BATCH_CHARS) break;
      batch.push(todo[i]); size += t.length; i++;
    }
    const { vectors, tokens: t } = await voyage(batch.map((j) => embedText(chunks[j])), 'document');
    if (vectors.length !== batch.length || vectors.some((v) => v.length !== D)) throw new Error('voyage returned wrong shape');
    batch.forEach((j, n) => fresh.push([keysOf[j], vectors[n]]));
    tokens += t;
    process.stdout.write(`\r  ${i} / ${todo.length}  tokens ${tokens}`);
    // checkpoint every ~20 batches so an interrupted run keeps what it paid for
    if (fresh.length >= BATCH * 20 || i === todo.length) save();
  }
  if (todo.length) console.log();

  function save() {
    const all = new Float32Array((keys.length + fresh.length) * D);
    all.set(old.subarray(0, keys.length * D));
    fresh.forEach(([k, v], n) => all.set(v, (keys.length + n) * D));
    writeFileSync(join(DIR, 'vectors.f32'), Buffer.from(all.buffer));
    writeFileSync(join(DIR, 'keys.json'), JSON.stringify([...keys, ...fresh.map(([k]) => k)]));
  }

  const finalKeys = [...keys, ...fresh.map(([k]) => k)];
  const finalRow = new Map(finalKeys.map((k, i) => [k, i]));
  const rows = new Uint32Array(chunks.map((c, i) => finalRow.get(keysOf[i])));
  writeFileSync(join(DIR, 'rows.u32'), Buffer.from(rows.buffer));
  const prevMeta = existsSync(join(DIR, 'meta.json')) ? JSON.parse(readFileSync(join(DIR, 'meta.json'), 'utf8')) : {};
  const meta = { model: MODEL, dim: D, input_type: 'document', embedded_text: 'title › section\\n\\ntext (no version)',
    n_chunks: chunks.length, n_unique: finalKeys.length, tokens_this_run: tokens, tokens_total: (prevMeta.tokens_total || 0) + tokens,
    chunks_jsonl_sha256: sha256(chunksText), built_at: new Date().toISOString() };
  writeFileSync(join(DIR, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
  console.log(`done: ${meta.n_unique} unique vectors for ${meta.n_chunks} chunks, ${tokens} tokens this run`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
