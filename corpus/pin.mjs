#!/usr/bin/env node
// Freezes the corpus: resolves every (source, version) to an exact git commit or URL list
// and writes corpus/sources.json. Run once per corpus release; fetch.mjs only reads sources.json.
//
//   node corpus/pin.mjs [--freeze YYYY-MM-DD]
//
// Rule for "which docs belong to version X": the docs a user saw for major X at the freeze date
// (last stable tag of that major, or the versioned docs folder at the freeze commit).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const GIT = join(ROOT, 'raw', '_git');
const UA = 'rn-drift-corpus/0.1 (+https://github.com/aleksandrovfe/rn-drift)';
const argFreeze = process.argv.indexOf('--freeze');
const FREEZE = argFreeze > 0 ? process.argv[argFreeze + 1] : new Date().toISOString().slice(0, 10);

const git = (repo, ...a) => execFileSync('git', ['-C', join(GIT, repo), ...a], { encoding: 'utf8', maxBuffer: 1 << 28 }).trim();
const npm = (...a) => JSON.parse(execFileSync('npm', ['view', ...a, '--json'], { encoding: 'utf8', maxBuffer: 1 << 26 }));

function clone(repo, url) {
  mkdirSync(GIT, { recursive: true });
  // treeless + no checkout: full commit history (~50 MB for expo), trees/blobs fetched on demand
  if (!existsSync(join(GIT, repo))) execFileSync('git', ['clone', '-q', '--filter=tree:0', '--no-checkout', url, join(GIT, repo)], { stdio: 'inherit' });
  else git(repo, 'fetch', '-q', '--tags', 'origin');
}
// last commit on the default branch at or before the freeze date (end of day UTC)
const headAt = (repo) => git(repo, 'rev-list', '-1', `--before=${FREEZE}T23:59:59Z`, 'origin/HEAD');
const commitDate = (repo, rev) => git(repo, 'log', '-1', '--format=%cs', rev);
const lastStableTag = (repo, pattern) => git(repo, 'tag', '-l', pattern).split('\n')
  .filter((t) => t && !/alpha|beta|rc|canary|next/i.test(t))
  .filter((t) => commitDate(repo, t + '^{commit}') <= FREEZE)
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop();
const releaseDates = (pkg) => npm(pkg, 'time');

const out = { freeze_date: FREEZE, pinned_at: new Date().toISOString(), sources: {} };

// ---------- Expo SDK: versioned pages + TypeDoc JSON (the API reference is rendered from JSON) ----------
clone('expo', 'https://github.com/expo/expo.git');
{
  const head = headAt('expo');
  // SDK 52/53/54 docs were deleted from main; take the parent of the deleting commit
  const removed = { 52: '7d360bfffb6999da651bdb14a7d15e356bbc9cff', 53: '74b9536478', 54: 'eb99a71e7d' };
  const rel = releaseDates('expo');
  const versions = {};
  for (let v = 52; v <= 58; v++) {
    const rev = removed[v] ? git('expo', 'rev-parse', `${removed[v]}^`) : head;
    versions[String(v)] = {
      git_sha: rev, commit_date: commitDate('expo', rev),
      paths: [`docs/pages/versions/v${v}.0.0`, `docs/public/static/data/v${v}.0.0`],
      release_date: rel[`${v}.0.0`]?.slice(0, 10) ?? null,
      note: removed[v] ? `deleted from main by ${removed[v]}; parent commit used` : undefined,
    };
  }
  // unversioned guides (router, config plugins, modules, push, linking...) = what docs.expo.dev shows at freeze
  const CURRENT_DIRS = ['bare', 'brownfield', 'config-plugins', 'debugging', 'develop', 'get-started', 'guides', 'linking',
    'modules', 'more', 'push-notifications', 'router', 'troubleshooting', 'tutorial', 'workflow', 'core-concepts.mdx', 'faq.mdx'];
  versions.current = { git_sha: head, commit_date: commitDate('expo', head), paths: CURRENT_DIRS.map((d) => `docs/pages/${d}`),
    release_date: null, note: 'unversioned guides at freeze; SDK 59 (canary only at freeze) excluded' };
  out.sources.expo = { repo: 'https://github.com/expo/expo', license: 'MIT', license_file: 'docs/LICENSE', versions };
}

// ---------- React Native: website/versioned_docs ----------
clone('rn', 'https://github.com/react/react-native-website.git'); // moved from facebook/ (old path 422s on Search API)
{
  const head = headAt('rn');
  const rel = releaseDates('react-native');
  const have = git('rn', 'ls-tree', '--name-only', head, 'website/versioned_docs/').split('\n').map((p) => p.split('version-')[1]);
  const versions = {};
  for (let m = 77; m <= 89; m++) {
    const v = `0.${m}`;
    if (!have.includes(v)) throw new Error(`react-native-website has no versioned_docs/version-${v} at ${head}`);
    versions[v] = { git_sha: head, commit_date: commitDate('rn', head), paths: [`website/versioned_docs/version-${v}`], release_date: rel[`${v}.0`]?.slice(0, 10) ?? null };
  }
  out.sources.rn = { repo: 'https://github.com/react/react-native-website', license: 'CC-BY-4.0', license_file: 'LICENSE-docs', versions };
}

// ---------- React Native Firebase: docs/ is not versioned, use last stable tag per major ----------
clone('rnfb', 'https://github.com/invertase/react-native-firebase.git');
{
  const rel = releaseDates('@react-native-firebase/app');
  const versions = {};
  for (let m = 21; m <= 27; m++) {
    const tag = lastStableTag('rnfb', `v${m}.*`);
    const sha = git('rnfb', 'rev-parse', `${tag}^{commit}`);
    versions[String(m)] = { git_sha: sha, tag, commit_date: commitDate('rnfb', sha), paths: ['docs'], release_date: rel[`${m}.0.0`]?.slice(0, 10) ?? null };
  }
  out.sources.rnfb = { repo: 'https://github.com/invertase/react-native-firebase', license: 'Apache-2.0', license_file: 'LICENSE', versions };
}

// ---------- Firebase JS SDK reference (modular, v9+): docs-devsite at release tags ----------
clone('fbjs', 'https://github.com/firebase/firebase-js-sdk.git');
{
  const rel = releaseDates('firebase');
  const versions = {};
  for (let m = 9; m <= 13; m++) {
    const tag = lastStableTag('fbjs', `firebase@${m}.*`);
    const sha = git('fbjs', 'rev-parse', `${tag}^{commit}`);
    versions[String(m)] = { git_sha: sha, tag, commit_date: commitDate('fbjs', sha), paths: ['docs-devsite'], release_date: rel[`${m}.0.0`]?.slice(0, 10) ?? null };
  }
  out.sources['firebase-ref'] = { repo: 'https://github.com/firebase/firebase-js-sdk', license: 'Apache-2.0', license_file: 'LICENSE',
    note: 'generated from TSDoc in the SDK source (Apache-2.0)', versions };
}

// ---------- Firebase guides (+ v8 namespaced reference): not on GitHub, Markdown via <url>.md.txt ----------
{
  const res = await fetch('https://firebase.google.com/llms.txt', { headers: { 'User-Agent': UA }, redirect: 'follow' });
  if (!res.ok) throw new Error(`llms.txt ${res.status}`);
  // "- [Title](https://firebase.google.com/docs/....md.txt): description"; .md.txt pages have no H1, keep the title
  const links = [...(await res.text()).matchAll(/\[([^\]]*)\]\((https:\/\/firebase\.google\.com\/docs\/[^)\s]+\.md\.txt)\)/g)];
  const urls = links.map((m) => m[2]);
  const titleOf = Object.fromEntries(links.map((m) => [m[2], m[1]]));
  const p = (u) => u.replace('https://firebase.google.com/docs/', '').replace(/\.md\.txt$/, '');
  // client-side JS only: per-product web/js pages, the platform-neutral Firestore client pages, AI Logic, callable functions
  const GUIDE = [
    /^(auth|database|storage|app-check|remote-config|analytics|cloud-messaging|perf-mon|in-app-messaging|installations)\/(web|js)\//,
    /^web\//,
    /^firestore\/(query-data|manage-data|client|pipelines|vector-search)\//, /^firestore\/(quickstart|data-model|best-practices|rtdb-vs-firestore)$/,
    /^ai-logic\//, /^ai-logic$/,
    /^functions\/(callable|callable-reference)$/,
    /^auth\/(where-to-start)$/,
  ];
  const guides = [...new Set(urls.filter((u) => GUIDE.some((re) => re.test(p(u)))))].sort();
  const v8 = [...new Set(urls.filter((u) => p(u).startsWith('reference/js/v8/')))].sort();
  // llms.txt lists some v8 pages twice, as Class and class (same content); keep one per case-folded URL
  const caseUnique = (list) => list.filter((u, i) => list.findIndex((x) => x.toLowerCase() === u.toLowerCase()) === i);
  const frel = releaseDates('firebase');
  out.sources['firebase-guides'] = {
    site: 'https://firebase.google.com/docs', index: 'https://firebase.google.com/llms.txt',
    license: 'CC-BY-4.0', code_license: 'Apache-2.0',
    note: 'live site, not versioned; snapshot taken at fetch time (fetched_at per document). Non-JS language tabs are dropped at build.',
    versions: {
      current: { urls: caseUnique(guides), titles: Object.fromEntries(caseUnique(guides).map((u) => [u, titleOf[u]])), release_date: null },
      8: { urls: caseUnique(v8), titles: Object.fromEntries(caseUnique(v8).map((u) => [u, titleOf[u]])), release_date: frel['8.0.0']?.slice(0, 10) ?? null, note: 'namespaced v8 reference, frozen on the site' },
    },
  };
}

writeFileSync(join(ROOT, 'sources.json'), JSON.stringify(out, null, 2) + '\n');
for (const [s, def] of Object.entries(out.sources))
  console.log(s.padEnd(16), Object.entries(def.versions).map(([v, d]) => `${v}${d.urls ? `(${d.urls.length} urls)` : ''}`).join(' '));
