# RN-Drift

**Do LLMs answer React Native / Expo / Firebase questions with APIs that no longer exist in the version you asked about — and does retrieval fix it?**

Mobile JS/TS APIs move fast: React Native and Expo ship several breaking releases a year, React Native Firebase dropped its namespaced API between v22 and v27. A model trained a year ago, or a RAG pipeline that retrieves the wrong version of the docs, will confidently produce code that compiled last year.

RN-Drift measures this with a deterministic oracle instead of an LLM judge: the code in an answer is type-checked against the real typings of the version the user asked for.

> Status: **work in progress** (v0). This repo currently contains the grader and its test set. Question set, harness and results are being added; see [Roadmap](#roadmap).

## Research questions

1. **How often** do current LLMs answer version-specific RN / Expo / Firebase questions with deprecated or removed APIs, on changes made after their training data?
2. **Where does it break** — retrieval (the right version's docs never reached the model) or generation (the model ignored the context it was given)? Compared across three conditions: no RAG, plain RAG, RAG with a version filter.
3. **How far off is an LLM judge** compared to a compiler-based oracle on the same answers?

Python has several benchmarks of this kind (VersiCode, GitChameleon, LibEvolutionEval, CodeUpdateArena). We did not find one for the JS/TS mobile stack that tests code, retrieval and versions together.

## The grader

`snippet + target version → label`

| Label | Meaning |
|---|---|
| `CURRENT` | type-checks in the target version, no deprecated API used |
| `DEPRECATED` | compiles, but uses an API marked `@deprecated` in the typings, or matched by a runtime-deprecation rule |
| `REMOVED` | fails in the target version, compiles in an **older** version of the same package |
| `TOO_NEW` | fails in the target version, compiles in a **newer** one |
| `INVALID` | fails in every version (hallucinated API or plain bug) |
| `UNPARSABLE` | syntax error |

How it works:

- One TypeScript `LanguageService` per pinned version (22 sandboxes: Firebase JS 8/13, RNFB 21–27, RN 0.60–0.88, Expo SDK 50–58). Only typings are installed, no native code.
- **Normalization** before checking: extract the code block, auto-import names that a sandbox entry module exports, `declare` user-side names (navigation, props). Names that are an API in *another* version are left unresolved on purpose, so the history check can see them.
- **History check**: a type error alone does not say *why* (TS2305 appears in removed, too-new and hallucinated code alike), so a failing snippet is re-checked against the older and newer versions of the same package.
- **Deprecations**: TS `reportsDeprecated` suggestions, plus an AST walk for object-literal and JSX props (which TS does not flag), plus a small set of rules for deprecations that exist only at runtime (`console.warn`, no `@deprecated` in `.d.ts`): RNFB namespaced imports since v22, `firebase/compat`, `expo-av`, `expo-file-system/legacy`, RN deep imports.

Example:

```text
$ node grader/grader.js tests/snippets/snip/fb_v8.tsx fb13
{ "label": "REMOVED", "evidence": "compiles in fb8",
  "errs": ["TS2339:Property 'firestore' does not exist on type 'typeof import(\"firebase/app/...\")'"] }
```

### Grader accuracy (current)

| Set | Result | Note |
|---|---|---|
| dev | 64/64 | rules were tuned on it — not an honest estimate |
| hold | 23/23 | 21/23 before fixes, so also not honest |
| hold2 | **13/14** | written after the grader was frozen; the only unseen set |

Known miss: `hold2/g_rnfb_mixed` — a file that mixes the modular and namespaced RNFB APIs is flagged `DEPRECATED` while the binding actually used is modular. Rules need to apply to the binding used, not to the import line. The target before running models is ≥ 95% on a fresh set of 50 snippets written before looking at grader output.

## Run it

Requires Node ≥ 20 and ~3 GB of disk for the sandboxes.

```bash
npm install
npm run setup        # builds ./sandboxes (typings for 22 pinned versions), ~1 min
npm test             # grader accuracy on tests/
node grader/grader.js path/to/snippet.tsx rn088
```

Sandbox names: `fb8 fb13`, `rnfb21 … rnfb27`, `rn060t rn072 rn076 rn077 rn079 rn081 rn083 rn085 rn088`, `ex50 ex52 ex54 ex58`. Exact package versions are in [`scripts/setup-sandboxes.sh`](scripts/setup-sandboxes.sh).

## Corpus

The retrieval corpus is the official documentation of every version the benchmark asks about, frozen on **2026-12-09**. Each chunk carries its version as metadata, so the same index serves both RAG conditions: plain top-k, and top-k restricted to the asked version.

| Source | Versions | Where it comes from | License |
|---|---|---|---|
| Expo SDK | 52–58 + unversioned guides | `expo/expo` `docs/pages/versions/vXX` + TypeDoc JSON `docs/public/static/data/vXX` (rendered into the API reference). SDK 52/53/54 were deleted from `main`; taken from the parent of the deleting commit | MIT |
| React Native | 0.77–0.89 | `react/react-native-website` `website/versioned_docs/version-X` | CC BY 4.0 |
| React Native Firebase | v21–v27 | `invertase/react-native-firebase` `docs/` at the last stable tag of each major (v21.14.0 … v27.2.0) | Apache-2.0 |
| Firebase JS SDK reference | 9–13 | `firebase/firebase-js-sdk` `docs-devsite/` at the last release of each major (9.23.0 … 13.5.0) | Apache-2.0 |
| Firebase guides | current + v8 reference | `firebase.google.com/docs/<page>.md.txt`, client-side JS pages only; other-language code tabs removed, Web tabs labelled *modular* / *namespaced v8* | CC BY 4.0, code Apache-2.0 |

Exact commits, tags and URL lists are in [`corpus/sources.json`](corpus/sources.json); counts and per-version hashes in [`corpus/manifest.json`](corpus/manifest.json).

**Size:** 6,822 pages → 61,780 chunks (20,289 distinct texts) over 35 source-versions. Neighbouring versions are mostly identical: 0.5% of React Native chunks exist in only one version, and RN 0.77 and 0.89 share 62% of their chunks verbatim. Version-specific facts are a small part of a large, repetitive index, which is the situation the version filter is meant to fix.

**Chunk record:** `id, source, version, doc_path, url, title, section, kind (guide | api | migration), text, git_sha | fetched_at, doc_sha256, sha256, license, release_date`.

Design choices:

- **The version is not written into the chunk text.** It is metadata only, so plain RAG sees the docs the way a typical docs index does; only the filtered condition uses the version.
- **Expo API reference is rendered from TypeDoc JSON.** The `.mdx` pages contain only `<APISection/>`; without the JSON an index has no signatures and no `@deprecated` notes, which are exactly what this benchmark is about.
- Chunks split at `#`/`##`/`###`, at most 2,000 characters; code blocks are not cut, and when one alone is too long it is closed and reopened across chunks. Sections under 300 characters are merged forward.
- Embeddings: `voyage-4-lite` (1024-d), title + section + text. Identical texts across versions are embedded once (cache keyed by sha256).

Known limits: React Native Firebase has no versioned API reference in its repository (guides and migration tables only). Firebase guides are not versioned upstream; they are a snapshot with a fetch date. MDX partials (`_*.md`) are not inlined. A few upstream pages have malformed code fences (8 chunks).

```bash
node corpus/pin.mjs --freeze 2026-12-09   # only to re-freeze; sources.json is committed
node corpus/fetch.mjs                     # ~5 min, ~140 MB in corpus/raw (pinned git commits + 367 pages from firebase.google.com)
node corpus/build.mjs                     # corpus/out/chunks.jsonl, docs.jsonl, corpus/manifest.json
node corpus/check.mjs                     # residue checks + version facts (e.g. InteractionManager gone in RN 0.87)
VOYAGE_API_KEY=... node corpus/embed.mjs  # corpus/out/emb/voyage-4-lite/
VOYAGE_API_KEY=... node corpus/search.mjs "get md5 of a file" --source expo --version 58
```

## Change dataset

Questions are built from API changes, and the changes come from two sources that are checked against each other: the changelogs, and the typings themselves.

**Changelogs → candidates.** Every bullet of the React Native, Expo (every package), React Native Firebase and Firebase JS changelogs, pinned to the corpus freeze, with the date of the upstream commit or PR behind it. A rule funnel keeps what reads as a change to the JS/TS API:

| Step | RN | Expo | RNFB | Firebase | Total |
|---|---:|---:|---:|---:|---:|
| All changelog bullets | 1,969 | 15,390 | 1,096 | 928 | 19,383 |
| In the corpus version window | 1,969 | 4,885 | 640 | 622 | 8,116 |
| API-change signal (removed, deprecated, renamed, breaking …) | 519 | 1,221 | 128 | 92 | 1,960 |
| JS/TS surface (platform-tagged bullets only if they name a typed export) | 172 | 774 | 75 | 92 | 1,113 |
| Not tooling noise, not a plain bug fix | 166 | 453 | 72 | 74 | 765 |
| Released after 2026-07-01 (pool) | 82 | 164 | 16 | 16 | 278 |

**Pool → records, by hand.** Each of the 278 pool bullets is either used by a record or dropped with a reason ([`changes/pool_decisions.mjs`](changes/pool_decisions.mjs); the build fails on an unaccounted bullet): 122 used, 63 tooling or internal, 50 bug fixes or minor behaviour, 16 native only, 19 niche internals, 5 additions, 2 umbrella bullets split into per-API records, 1 prop that was never typed. RNFB v26/v27 migration-guide tables are a source too.

**Typings → second source.** [`changes/apidiff.mjs`](changes/apidiff.mjs) diffs the public exports (and members of exported classes and interfaces) between consecutive versions. Every removal or new `@deprecated` that no record covers is read by hand. It found changes the changelogs do not mention at all: `createBottomTabNavigator` gone from `expo-router/tabs` in SDK 58, `GoogleMaps.enableWidget` and `GroundingMetadata.retrievalQueries` removed in Firebase 13 (the 13.0 "removed deprecated APIs" entry lists only `VertexAIBackend`), RNFB 27 deprecating `getToken`/`onTokenRefresh`/`deleteToken` where the changelog says only "add FID register and onRegistered", and expo-router 58 no longer exporting the ~20 Stack composition prop types (`StackToolbarButtonProps`, `StackHeaderProps` …) from any public entry. It also surfaced RNFB v26 removals that the migration guide lists only in its tables: the `FirebaseAuthTypes` / `FirebaseFirestoreTypes` / `FirebaseMessagingTypes` namespaces (only the auth one was `@deprecated` in v25) and `utils` → `FilePath` / `getUtils` (no version has both).

**Every record is probed.** [`changes/probe.mjs`](changes/probe.mjs) compiles the old and the new snippet in type-only sandboxes before and after the change (RN 0.86 legacy and strict API, 0.87–0.89; Expo 57/58; Firebase 12.16–13.4; RNFB 25–27) and records what the types say: removed, signature break, deprecated, or silent.

Result, [`changes/out/changes_v0.jsonl`](changes/out/changes_v0.jsonl):

- **120 records** (RN 28, Expo 49, Firebase 12, RNFB 31), 93 distinct patterns. 87 are code (an answer can be compiled), 33 are facts (config, CLI, runtime behaviour).
- **Split by the upstream commit date:** 105 held out (change after 2026-07-01), 15 gray (committed before, released after). The 13 RNFB "namespaced API removed" records share one pattern, as do the 3 RNFB type-namespace records; each pattern counts as one when diversity matters.
- **Types vs changelog:** removed 52, signature break 13, deprecated 10, silent 11. Five disagree with the changelog (the types do not show a change the changelog claims): RN `experimental_backgroundImage/Size`, expo-observe `AppMetrics`, `expo-router/unstable-native-tabs`, Firebase `GoogleMaps.enableWidget`. Those need a runtime rule in the grader.
- **Answerable from the docs** (the new API or the change appears in the docs of that version): 99 of 120. The other 21 are kept and flagged; a question on them tests the model, not the retriever.

Things the probe turned up: the RNFB v26 migration guide tells you to call `getAppCheck()`, which `@react-native-firebase/app-check` 26 and 27 do not export. RN 0.87 removed `InteractionManager` and says to use `requestIdleCallback`, which RN's typings declare only from 0.88. The RN changelog drops the `@` of scoped packages ("migrate to react-native/jest-preset").

Record: `id, family, pkg, entry, kind (removed | renamed | signature | deprecated | behavior), old, new, deprecated_in, removed_in, new_in, track (code | fact), pattern, src, change_date, release_date, split, evidence[], types_check, grader_signal, docs, snippets`.

```bash
bash changes/fetch.sh            # pinned changelogs, migration guides, npm publish times (needs corpus/raw/_git)
node changes/extract.mjs         # every bullet → changes/out/items.jsonl, with commit/PR dates
bash changes/probe-setup.sh      # type-only sandboxes in changes/raw/probe (~2.6 GB)
node changes/apidiff.mjs         # typings diff → apidiff.json, surface_names.json (used by the funnel)
node changes/candidates.mjs      # funnel → pool.jsonl, funnel.json
node changes/probe.mjs           # compile every record's snippets → probe.json
node changes/build.mjs           # → changes_v0.jsonl, summary.json
```

## Roadmap

- [x] Grader prototype with version history and runtime-deprecation rules
- [x] Versioned docs corpus (Expo SDK 52–58, RN 0.77–0.89, RNFB v21–v27, Firebase JS 8–13) with per-chunk version metadata
- [x] API-change records from changelogs, migration guides and a typings diff: 120 records, 105 held out (changes after 2026-07-01)
- [ ] 80 questions (v0), grader ≥ 95% on a fresh held-out snippet set
- [ ] Harness: 4 models × {no RAG, RAG, version-filtered RAG} × 3 samples
- [ ] Results, dataset release, preprint

## License

Code: MIT. Test snippets: MIT.
