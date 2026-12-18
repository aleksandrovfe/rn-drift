// Step 1 of the change dataset: every changelog bullet of the four stacks -> one record with
// version, release date and the date the change itself became public (upstream commit date).
// Inputs are pinned to the corpus freeze (2026-12-09): see changes/fetch.sh.
// Output: changes/out/items.jsonl (one line per bullet, no filtering yet).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const RAW = path.join(ROOT, 'raw');
const CORPUS_GIT = path.join(ROOT, '..', 'corpus', 'raw', '_git');
const FREEZE = '2026-12-09';
const sources = JSON.parse(fs.readFileSync(path.join(ROOT, '..', 'corpus', 'sources.json'), 'utf8'));

const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 1 << 30 });

// commit sha (full) -> committer date (ISO day); also PR number -> date via "(#123)" in the subject
function commitIndex(dir, ref = '--all') {
  const bySha = new Map(), byPr = new Map();
  for (const line of git(dir, 'log', ref, '--format=%H\t%cI\t%s').split('\n')) {
    if (!line) continue;
    const [sha, date, subj] = line.split('\t');
    const day = date.slice(0, 10);
    bySha.set(sha, day);
    for (const m of subj.matchAll(/\(#(\d+)\)/g)) if (!byPr.has(m[1]) || byPr.get(m[1]) > day) byPr.set(m[1], day);
  }
  const lookup = short => {
    if (!short) return null;
    if (bySha.has(short)) return bySha.get(short);
    for (const [s, d] of bySha) if (s.startsWith(short)) return d; // short sha
    return null;
  };
  return { lookup, byPr };
}

// bullets with continuation lines; tracks ##, ###, #### headings
function* bullets(file, { version }) {
  const lines = fs.readFileSync(file, 'utf8').replace(/\r/g, '').split('\n');
  let h2 = null, h3 = null, h4 = null, cur = null, line_no = 0;
  const flush = function* () { if (cur) { yield cur; cur = null; } };
  for (const [i, line] of lines.entries()) {
    const h = line.match(/^(#{2,4}) (.*)$/);
    if (h) {
      yield* flush();
      if (h[1] === '##') { h2 = version(h[2]); h3 = h4 = null; }
      else if (h[1] === '###') { h3 = h[2].trim(); h4 = null; }
      else h4 = h[2].trim();
      continue;
    }
    const b = line.match(/^[-*] (.*)$/);
    if (b) { yield* flush(); if (h2) cur = { ver: h2, section: h3, sub: h4, text: b[1], line: i + 1 }; continue; }
    if (cur && /^\s{2,}\S/.test(line) && !/^\s+- @firebase\//.test(line)) { cur.text += '\n' + line.trim(); continue; }
    if (cur && line.trim() === '') continue; // blank inside a bullet: keep collecting continuation
    yield* flush();
  }
  yield* flush();
}
const platformOf = (sub, text) => {
  if (/android/i.test(sub || '')) return 'android';
  if (/ios/i.test(sub || '')) return 'ios';
  const t = text.match(/^\s*\[(android|ios|web|macos|tvos)[^\]]*\]/i); // Expo "[Android] ..."
  if (t) return t[1].toLowerCase();
  const r = text.match(/^\*\*[\w ,-]*\b(android|ios)\b[\w ,-]*:\*\*/i); // RNFB "**app, ios:**"
  return r ? r[1].toLowerCase() : null;
};
const out = [];
const push = r => out.push({ id: `${r.family}:${r.package}@${r.version}#${r.line}`, ...r });

// ---------- React Native (facebook/react-native CHANGELOG.md at the freeze commit)
{
  const idx = commitIndex(path.join(RAW, '_git', 'rn-core'));
  const npm = JSON.parse(fs.readFileSync(path.join(RAW, 'npm', 'react-native.json'), 'utf8'));
  const file = path.join(RAW, 'src', 'rn_CHANGELOG.md');
  for (const b of bullets(file, { version: h => (h.match(/^v?(\d+\.\d+\.\d+)/) || [])[1] || null })) {
    const minor = b.ver.split('.').slice(0, 2).join('.');
    const sha = (b.text.match(/\(\[([0-9a-f]{7,40})\]\(https:\/\/github\.com\/[\w-]+\/react-native\/commit\/([0-9a-f]{40})/) || [])[2];
    const rcs = Object.keys(npm).filter(v => v.startsWith(minor + '.0-rc') || v === minor + '.0').map(v => npm[v].slice(0, 10)).sort();
    push({
      family: 'rn', package: 'react-native', version: b.ver, major: minor, line: b.line,
      section: b.section, platform: platformOf(b.sub, b.text),
      area: (b.text.match(/^\*\*([^*]+)\*\*:/) || [])[1] || null,
      text: b.text.replace(/\s*\(\[[0-9a-f]{7,}\]\(.*$/s, '').replace(/^\*\*[^*]+\*\*:\s*/, ''),
      release_date: npm[b.ver]?.slice(0, 10) || null, first_rc_date: rcs[0] || null,
      commit: sha || null, change_date: idx.lookup(sha),
      url: `https://github.com/facebook/react-native/blob/main/CHANGELOG.md#v${b.ver.replace(/\./g, '')}`,
    });
  }
}

// ---------- Expo (packages/*/CHANGELOG.md at the corpus commit; package major == SDK since 55)
{
  const idx = commitIndex(path.join(CORPUS_GIT, 'expo'));
  const sdkRelease = Object.fromEntries(Object.entries(sources.sources.expo.versions).map(([k, v]) => [k, v.release_date]));
  const base = path.join(RAW, '_git', 'expo-shallow', 'packages');
  const files = fs.readdirSync(base).flatMap(p => p.startsWith('@')
    ? fs.readdirSync(path.join(base, p)).map(q => `${p}/${q}`) : [p])
    .filter(p => fs.existsSync(path.join(base, p, 'CHANGELOG.md')));
  for (const pkg of files) {
    for (const b of bullets(path.join(base, pkg, 'CHANGELOG.md'), { version: h => h.trim() })) {
      const m = b.ver.match(/^(\d+\.\d+\.\d+[^\s]*)(?:\s+—\s+(\d{4}-\d{2}-\d{2}))?/);
      if (!m || /unpublished/i.test(b.ver)) continue;
      const [, ver, date] = m;
      const pr = (b.text.match(/\[#(\d+)\]\(https:\/\/github\.com\/expo\/expo\/pull\/\d+\)/) || [])[1] || null;
      const major = ver.split('.')[0];
      push({
        family: 'expo', package: pkg, version: ver, major, line: b.line,
        section: b.section, platform: platformOf(null, b.text),
        text: b.text.replace(/\s*\(\[#\d+\]\(.*$/s, ''),
        release_date: date || null, sdk: Number(major) >= 55 ? major : null,
        sdk_release_date: Number(major) >= 52 ? sdkRelease[major] || null : null,
        unreleased: Number(major) >= 59, // SDK 59 was canary-only at the freeze
        pr, change_date: pr ? idx.byPr.get(pr) || null : null,
        url: `https://github.com/expo/expo/blob/${sources.sources.expo.versions['58'].git_sha}/packages/${pkg}/CHANGELOG.md`,
      });
    }
  }
}

// ---------- React Native Firebase (CHANGELOG.md at v27.2.0)
{
  const idx = commitIndex(path.join(CORPUS_GIT, 'rnfb'));
  const file = path.join(RAW, 'src', 'rnfb_CHANGELOG.md');
  for (const b of bullets(file, { version: h => { const m = h.match(/^\[?(\d+\.\d+\.\d+)\]?.*\((\d{4}-\d{2}-\d{2})\)/); return m ? `${m[1]}|${m[2]}` : null; } })) {
    const [ver, date] = b.ver.split('|');
    const sha = (b.text.match(/\/commit\/([0-9a-f]{40})/) || [])[1] || null;
    push({
      family: 'rnfb', package: '@react-native-firebase', version: ver, major: ver.split('.')[0], line: b.line,
      section: b.section, platform: platformOf(null, b.text),
      area: (b.text.match(/^\*\*([^*]+):\*\*/) || [])[1] || null,
      text: b.text.replace(/\s*\(\[[#0-9a-f]+\]\(.*$/s, '').replace(/^\*\*[^*]+:\*\*\s*/, ''),
      release_date: date, commit: sha, change_date: idx.lookup(sha) || (b.section?.includes('BREAKING') ? null : null),
      url: `https://github.com/invertase/react-native-firebase/blob/v27.2.0/CHANGELOG.md`,
    });
  }
}

// ---------- Firebase JS SDK (packages/*/CHANGELOG.md at firebase@13.5.0, changesets, deduped by commit)
{
  const idx = commitIndex(path.join(CORPUS_GIT, 'fbjs'));
  const npm = JSON.parse(fs.readFileSync(path.join(RAW, 'npm', 'firebase.json'), 'utf8'));
  const base = path.join(RAW, '_git', 'fbjs-shallow', 'packages');
  // which umbrella `firebase@X` first shipped a commit: parse packages/firebase/CHANGELOG.md
  const shipped = new Map();
  { let ver = null;
    for (const line of fs.readFileSync(path.join(base, 'firebase', 'CHANGELOG.md'), 'utf8').split('\n')) {
      const h = line.match(/^## (\d+\.\d+\.\d+)$/); if (h) { ver = h[1]; continue; }
      if (ver) for (const m of line.matchAll(/\/commit\/([0-9a-f]{40})/g)) shipped.set(m[1], ver); // file is newest-first: last write = oldest
    } }
  const seen = new Set();
  for (const pkg of fs.readdirSync(base).filter(p => fs.existsSync(path.join(base, p, 'CHANGELOG.md')))) {
    for (const b of bullets(path.join(base, pkg, 'CHANGELOG.md'), { version: h => (h.match(/^(\d+\.\d+\.\d+)/) || [])[1] || null })) {
      if (/^Updated dependencies/.test(b.text)) continue;
      const sha = (b.text.match(/\/commit\/([0-9a-f]{40})/) || [])[1] || null;
      const key = sha || b.text;
      if (seen.has(key)) continue; seen.add(key);
      const fbv = sha ? shipped.get(sha) || null : null;
      push({
        family: 'firebase', package: `@firebase/${pkg}`, version: b.ver, major: fbv ? fbv.split('.')[0] : null, line: b.line,
        section: b.section, platform: null, firebase_version: fbv,
        text: b.text.replace(/^\[`[0-9a-f]+`\]\([^)]*\)\s*(\[#\d+\]\([^)]*\)\s*)?(\(fixes [^)]*\)\)\s*)?(Thanks [^!]*! )?-\s*/, ''),
        release_date: fbv ? npm[fbv]?.slice(0, 10) || null : null,
        commit: sha, change_date: idx.lookup(sha),
        url: `https://github.com/firebase/firebase-js-sdk/blob/firebase%4013.5.0/packages/${pkg}/CHANGELOG.md`,
      });
    }
  }
}

fs.mkdirSync(path.join(ROOT, 'out'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'out', 'items.jsonl'), out.map(r => JSON.stringify(r)).join('\n') + '\n');
const by = {};
for (const r of out) { const k = r.family; by[k] ||= { n: 0, dated: 0 }; by[k].n++; if (r.change_date) by[k].dated++; }
console.log('freeze', FREEZE, 'items', out.length, JSON.stringify(by));
