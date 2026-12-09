#!/usr/bin/env node
// Materializes corpus/sources.json into corpus/raw/<source>/<version>/...
//   git sources: files at the pinned commit (git restore from a treeless clone; no network once cached)
//   firebase-guides: <url>.md.txt downloads, one request at a time, with a fetch log
// Idempotent: a version whose .pin file matches is skipped. Pass --force to redo everything.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const RAW = join(ROOT, 'raw');
const GIT = join(RAW, '_git');
const UA = 'rn-drift-corpus/0.1 (+https://github.com/aleksandrovfe/rn-drift)';
const FORCE = process.argv.includes('--force');
const ONLY = process.argv.find((a) => a.startsWith('--only='))?.slice(7); // e.g. --only=expo
const SRC = JSON.parse(readFileSync(join(ROOT, 'sources.json'), 'utf8'));
const REPO_DIR = { expo: 'expo', rn: 'rn', rnfb: 'rnfb', 'firebase-ref': 'fbjs' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One shallow, blobless repo per pinned commit: `fetch --depth 1 --filter=blob:none <sha>` brings every tree
// of that commit in one pack, then `git restore` fetches the needed blobs in one batch. (A treeless clone
// fetches trees one object at a time: ~5 min per Expo version instead of seconds.)
function shaRepo(source, url, sha) {
  const dir = join(GIT, 'at', `${REPO_DIR[source]}-${sha.slice(0, 12)}`);
  if (!existsSync(join(dir, '.git'))) {
    mkdirSync(dir, { recursive: true });
    execFileSync('git', ['-C', dir, 'init', '-q']);
    execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', url + '.git']);
    execFileSync('git', ['-C', dir, 'config', 'remote.origin.promisor', 'true']);
    execFileSync('git', ['-C', dir, 'config', 'remote.origin.partialclonefilter', 'blob:none']);
    execFileSync('git', ['-C', dir, 'fetch', '-q', '--depth', '1', '--filter=blob:none', 'origin', sha], { stdio: 'inherit' });
  }
  return dir;
}

for (const [source, def] of Object.entries(SRC.sources)) {
  if (ONLY && ONLY !== source) continue;
  for (const [version, v] of Object.entries(def.versions)) {
    const dest = join(RAW, source, version);
    const pinKey = JSON.stringify(v.git_sha ? { sha: v.git_sha, paths: v.paths } : { urls: v.urls });
    const pinFile = join(dest, '.pin');
    if (!FORCE && existsSync(pinFile) && readFileSync(pinFile, 'utf8') === pinKey) { console.log(`= ${source}@${version}`); continue; }
    rmSync(dest, { recursive: true, force: true });
    mkdirSync(dest, { recursive: true });
    const t0 = Date.now();
    if (v.git_sha) {
      const repo = shaRepo(source, def.repo, v.git_sha);
      // keep only paths that exist at this commit (e.g. faq.mdx may be absent in older commits)
      const present = v.paths.filter((p) => execFileSync('git', ['-C', repo, 'ls-tree', '--name-only', v.git_sha, p], { encoding: 'utf8' }).trim());
      const missing = v.paths.filter((p) => !present.includes(p));
      if (missing.length) console.warn(`! ${source}@${version}: missing at ${v.git_sha.slice(0, 10)}: ${missing.join(', ')}`);
      // all blobs of these paths in one request (restore alone would lazy-fetch them one by one)
      const oids = execFileSync('git', ['-C', repo, 'ls-tree', '-r', v.git_sha, '--', ...present], { encoding: 'utf8', maxBuffer: 1 << 28 })
        .split('\n').filter((l) => / blob /.test(l)).map((l) => l.split(/\s+/)[2]);
      execFileSync('git', ['-C', repo, '-c', 'fetch.negotiationAlgorithm=noop', 'fetch', '-q', 'origin', '--no-tags', '--no-write-fetch-head',
        '--recurse-submodules=no', '--filter=blob:none', '--stdin'], { input: oids.join('\n') + '\n', stdio: ['pipe', 'inherit', 'inherit'] });
      execFileSync('git', ['-C', repo, `--work-tree=${dest}`, 'restore', `--source=${v.git_sha}`, '--worktree', '--', ...present], { stdio: 'inherit' });
    } else {
      const log = [];
      for (const url of v.urls) {
        const rel = url.replace('https://firebase.google.com/docs/', '').replace(/\.md\.txt$/, '') + '.md';
        let status = 0, text = '';
        for (let attempt = 0; attempt < 4; attempt++) {
          try {
            const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(30_000) });
            status = res.status; text = await res.text();
            if (res.ok || (status >= 400 && status < 500 && status !== 429)) break;
          } catch (e) { status = -1; text = String(e); }
          await sleep(2 ** attempt * 1000);
        }
        log.push({ url, path: rel, status, bytes: text.length, fetched_at: new Date().toISOString() });
        if (status === 200) { mkdirSync(dirname(join(dest, rel)), { recursive: true }); writeFileSync(join(dest, rel), text); }
        else console.warn(`! ${status} ${url}`);
        await sleep(250); // be polite to firebase.google.com
      }
      writeFileSync(join(dest, '.fetch_log.json'), JSON.stringify(log, null, 1));
    }
    writeFileSync(pinFile, pinKey);
    const n = execFileSync('find', [dest, '-type', 'f', '!', '-name', '.*'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean).length;
    console.log(`+ ${source}@${version}: ${n} files, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
}
