// Step 2: funnel from all changelog bullets to the pool that gets read by hand.
// Every step is a named predicate so the funnel table in the paper comes from this file.
// Output: out/pool.jsonl (items to label), out/funnel.json (counts per step and family).
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const items = fs.readFileSync(path.join(ROOT, 'out', 'items.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);

// Split dates. HELD_OUT: after every published training cutoff of the v0 models (latest: Claude Haiku 5.5, Jun 2026).
// GRAY: committed before that but released after (a model may have seen the PR, unlikely the docs).
export const HELD_OUT_FROM = '2026-07-01';
const FREEZE = '2026-12-09';

const inWindow = r => ({
  rn: () => Number(r.major.split('.')[1]) >= 77,                       // corpus: RN 0.77–0.89
  expo: () => Number(r.major) >= 52 && Number(r.major) <= 58,          // corpus: SDK 52–58 (59 = canary at freeze)
  rnfb: () => Number(r.major) >= 21,                                   // corpus: v21–v27
  firebase: () => Number(r.major) >= 9,                                // corpus: firebase 9–13
})[r.family]();
const released = r => !r.unreleased && (r.release_date || r.sdk_release_date || r.change_date || '') <= FREEZE;

const SIGNAL = /deprecat|remov|renam|replac|no longer|instead|drop(ped)? support|migrat|in favou?r of|moved to|breaking|is gone|are gone/i;
const apiSignal = r => /break|deprecat|remov|major/i.test(r.section || '') || SIGNAL.test(r.text);

const NATIVE_AREA = /c\+\+|legacy arch|gradle|cocoapods|spm|kotlin|java\b|objective|swift|xcode|podfile|ndk|jni|hermes|fabric|turbomodule|codegen|bridge|build|cmake|^ios$|^android$|\bsdk\b|deps|e2e|ci\b/i;
const NATIVE_TEXT = /\b(Podfile|gradle|AppDelegate|MainApplication|Info\.plist|AndroidManifest|xcframework|Kotlin|Swift|SwiftUI|Objective-C|C\+\+|JNI|CocoaPods|SPM|TurboModules?|New Architecture|precompiled|prebuilt)\b|\.(h|mm?|kt|swift)\b/;
// Platform-tagged bullets are kept when they name a JS export in backticks (InputAccessoryView sits under "Android specific" in RN 0.88).
// "JS name" = a backticked token that is a public export or member in that family's typings (out/surface_names.json from apidiff.mjs).
const SURFACE_FILE = path.join(ROOT, 'out', 'surface_names.json');
const SURFACE = fs.existsSync(SURFACE_FILE) ? Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(SURFACE_FILE, 'utf8'))).map(([k, v]) => [k, new Set(v)])) : {};
const namesJs = r => [...r.text.matchAll(/`<?([A-Za-z_$][\w$]*)(?:\.([A-Za-z_$][\w$]*))?(?:\(\))?>?`/g)].some(m => SURFACE[r.family]?.has(m[2] || m[1]) && SURFACE[r.family]?.has(m[1]));
const jsSurface = r => !NATIVE_AREA.test(r.area || '') && !NATIVE_TEXT.test(r.text)
  && (!(r.platform && r.platform !== 'web') || (namesJs(r) && /deprecat|remov|renam|replac|no longer/i.test(r.text)));

const NOISE = /Force-bump|^\s*\[Internal\]|Vitest|test suite|snapshots?\b|dependabot|\bdependency\b|\bdependencies\b|polyfills? now that/i;
const notNoise = r => !NOISE.test(r.text)
  && !(/Others/.test(r.section || '') && !/deprecat|remov|renam/i.test(r.text));               // "Others" only if it deprecates/removes
// Changesets put real API changes under "Patch Changes": only bullets that read as a fix are dropped.
const reads_as_fix = r => !/break|deprecat|remov/i.test(r.section || '') && (/bug fix/i.test(r.section || '') || /^(\[[^\]]+\]\s*)?(Fix|Fixed|Resolve|Prevent|Handle)\b/.test(r.text));
const notBugfix = r => !(reads_as_fix(r) && !/deprecat|remov|renam|replac|no longer (accept|support|export|available)|in favou?r of|is gone|are gone/i.test(r.text));

const changeDay = r => r.change_date || r.release_date || r.sdk_release_date;
const releaseDay = r => r.release_date || r.sdk_release_date || changeDay(r);
const split = r => changeDay(r) >= HELD_OUT_FROM ? 'held_out' : releaseDay(r) >= HELD_OUT_FROM ? 'gray' : 'seen';

const steps = [
  ['all changelog bullets', () => true],
  ['in corpus version window', inWindow],
  ['released by freeze 2026-12-09', released],
  ['API-change signal', apiSignal],
  ['JS/TS surface (not native/build)', jsSurface],
  ['not tooling noise', notNoise],
  ['not a plain bug fix', notBugfix],
  ['released after 2026-07-01 (held_out + gray)', r => split(r) !== 'seen'],
];
const fams = ['rn', 'expo', 'rnfb', 'firebase'];
if (process.argv[1] === new URL(import.meta.url).pathname) {
let cur = items; const funnel = [];
for (const [name, f] of steps) {
  cur = cur.filter(f);
  const row = { step: name, total: cur.length };
  for (const x of fams) row[x] = cur.filter(r => r.family === x).length;
  funnel.push(row);
}
const pool = cur.map(r => ({ ...r, split: split(r) }));
const hrow = { step: 'of which held_out (change after 2026-07-01)', total: pool.filter(r => r.split === 'held_out').length };
for (const x of fams) hrow[x] = pool.filter(r => r.family === x && r.split === 'held_out').length;
funnel.push(hrow);

fs.writeFileSync(path.join(ROOT, 'out', 'pool.jsonl'), pool.map(r => JSON.stringify(r)).join('\n') + '\n');
fs.writeFileSync(path.join(ROOT, 'out', 'funnel.json'), JSON.stringify(funnel, null, 1) + '\n');
for (const r of funnel) console.log(r.step.padEnd(46), fams.map(x => String(r[x]).padStart(6)).join(''), String(r.total).padStart(7));
}
