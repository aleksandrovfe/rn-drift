#!/usr/bin/env node
// corpus/raw/<source>/<version>/... → corpus/out/chunks.jsonl, corpus/out/docs.jsonl, corpus/manifest.json
//
// Every chunk carries: id, source, version, doc_path, url, title, section, kind, text,
// git_sha | fetched_at, doc_sha256 (raw file bytes), sha256 (chunk text), license, release_date.
// The version is metadata only: it is NOT written into the chunk text, so the plain-RAG
// condition sees the docs the way a typical docs index does (see README, "Corpus").
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderTypedoc } from './typedoc.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const RAW = join(ROOT, 'raw');
const OUT = join(ROOT, 'out');
const SRC = JSON.parse(readFileSync(join(ROOT, 'sources.json'), 'utf8'));
export const MAX = 2000; // chars per chunk, same as rn-docs-assistant
const MIN = 50;          // drop shorter chunks (headings only, stray lines)
const SMALL = 300;       // sections shorter than this are merged into the next one of the same page

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
// some upstream files use CRLF (e.g. RN 0.80–0.86 flexbox.md); hashes stay on raw bytes, parsing on LF text
const nl = (s) => s.replace(/\r\n?/g, '\n');
const warnings = [];
const warn = (w) => { warnings.push(w); };

// ---------------------------------------------------------------- markdown / MDX cleaning

function splitFrontmatter(raw) {
  raw = nl(raw);
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  if (!m) return { fm: {}, body: raw };
  const fm = {};
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (kv) fm[kv[1]] = kv[2].trim().replace(/^(['"])([\s\S]*)\1$/, '$2');
  }
  return { fm, body: raw.slice(m[0].length) };
}

// split into [{code:true|false, text}] on ``` / ~~~ fences (fences are never edited)
function fences(md) {
  const out = []; let buf = []; let inCode = false; let marker = '';
  for (const line of md.split('\n')) {
    const f = line.match(/^\s*(?:>\s*)?(`{3,}|~{3,})/);
    if (!inCode && f) { if (buf.length) out.push({ code: false, text: buf.join('\n') }); buf = [line]; inCode = true; marker = f[1]; continue; }
    const bare = line.trim().replace(/^>\s*/, '');
    if (inCode && f && bare.startsWith(marker[0].repeat(marker.length)) && bare.replace(/[`~]/g, '') === '') {
      buf.push(line); out.push({ code: true, text: buf.join('\n') }); buf = []; inCode = false; continue;
    }
    buf.push(line);
  }
  if (buf.length) out.push({ code: inCode, text: buf.join('\n') });
  return out;
}

// read one JSX opening tag starting at s[i] === '<'; returns { end, name, attrs, selfClosing } or null
function readTag(s, i) {
  const nm = s.slice(i).match(/^<([A-Z][\w.]*)/);
  if (!nm) return null;
  let j = i + nm[0].length, depth = 0, q = null;
  for (; j < s.length; j++) {
    const c = s[j];
    if (q) { if (c === '\\') { j++; continue; } if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === '`') { q = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0) {
      const raw = s.slice(i, j + 1);
      return { end: j + 1, name: nm[1], raw, selfClosing: /\/\s*>$/.test(raw) };
    }
  }
  return null;
}
const attr = (raw, name) => {
  const m = raw.match(new RegExp(`\\s${name}=(?:"([^"]*)"|'([^']*)'|\\{\\s*['"\`]([^'"\`]*)['"\`]\\s*\\})`));
  return m ? (m[1] ?? m[2] ?? m[3]) : undefined;
};
const strings = (raw) => [...raw.matchAll(/(["'`])((?:\\.|(?!\1)[^\\])*)\1/g)].map((m) => m[2]);

// convert one component's opening tag; ctx supplies source-specific renderers (APISection)
function convertTag(t, ctx) {
  const n = t.name;
  if (n === 'APISection') return ctx.apiSection ? ctx.apiSection(t.raw) : '';
  if (n === 'APIInstallSection') {
    const pkg = attr(t.raw, 'packageName') || ctx.fm?.packageName;
    return pkg ? `## Installation\n\n\`\`\`sh\nnpx expo install ${pkg}\n\`\`\`` : '';
  }
  if (n === 'Terminal') {
    const m = t.raw.match(/cmd=\{\s*\[([\s\S]*?)\]\s*\}/);
    const cmds = m ? strings(m[1]).map((c) => c.replace(/^\$\s*/, '')).filter((c) => c && !/^#/.test(c)) : [];
    return cmds.length ? '```sh\n' + cmds.join('\n') + '\n```' : '';
  }
  if (/^(Collapsible|Tab|TabItem|Step|Section|Details)$/.test(n)) {
    const label = attr(t.raw, 'summary') || attr(t.raw, 'label') || attr(t.raw, 'title') || (n === 'TabItem' ? attr(t.raw, 'value') : undefined);
    return label ? `**${label}**` : '';
  }
  if (/^(IOS|Android)Permissions$/.test(n)) {
    const perms = strings(t.raw.match(/permissions=\{([\s\S]*)\}/)?.[1] || '');
    return perms.length ? `${n.startsWith('IOS') ? 'iOS' : 'Android'} permissions: ${perms.map((x) => `\`${x}\``).join(', ')}` : '';
  }
  if (n === 'BoxLink' || n === 'Requirement') {
    const title = attr(t.raw, 'title'); const desc = attr(t.raw, 'description');
    return title ? `- ${title}${desc ? ` — ${desc}` : ''}` : '';
  }
  if (n === 'ConfigPluginProperties') {
    // properties={[{ name: 'x', platform: 'ios', description: '...', default: '...' }, ...]}
    const items = [...t.raw.matchAll(/\{\s*name:\s*(['"`])(.*?)\1([\s\S]*?)\}/g)].map((m) => {
      const d = m[3].match(/description:\s*(['"`])((?:\\.|(?!\1)[\s\S])*)\1/);
      const def = m[3].match(/default:\s*(['"`])((?:\\.|(?!\1)[\s\S])*)\1/);
      return `- \`${m[2]}\`${def ? ` (default \`${def[2]}\`)` : ''}${d ? ` — ${d[2].replace(/\s+/g, ' ')}` : ''}`;
    });
    return items.length ? 'Config plugin properties:\n\n' + items.join('\n') : '';
  }
  return ''; // layout / media / interactive widgets carry no API text
}

function cleanProse(text, ctx) {
  // protect inline code
  const codes = [];
  let s = text.replace(/`[^`\n]+`/g, (m) => { codes.push(m); return `\u0000${codes.length - 1}\u0000`; });
  s = s.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/<!--[\s\S]*?-->/g, '');
  // JSX fragments as attribute values: summary={<>What's the Host component?</>} → summary="..."
  s = s.replace(/=\{\s*<>([\s\S]*?)<\/>\s*\}/g, (_, t) => '="' + t.replace(/<[^>]*>/g, '').replace(/"/g, "'").replace(/\s+/g, ' ').trim() + '"');
  // MDX module lines: multi-line `import {\n a,\n b\n} from '...'` first, then single-line import/export
  s = s.replace(/^import\s+(?:type\s+)?\{[^}]*\}\s*from\s*['"][^'"]+['"];?[ \t]*$/gm, '');
  // (syntax only: a prose line such as "import them from `firebase/auth/web-extension`:" must survive)
  s = s.split('\n').filter((l) => !(/^\s*import\s+(?:[\w*{][^'"]*\sfrom\s+)?['"][^'"]+['"];?(\s*import\s.+)?\s*$/.test(l)
    || /^\s*export\s+(?:default\s|const\s|let\s|function\s|\{)/.test(l))).join('\n');
  // JSX components
  let out = '';
  for (let i = 0; i < s.length;) {
    if (s[i] === '<' && /[A-Z]/.test(s[i + 1] || '')) {
      const t = readTag(s, i);
      if (t) { out += convertTag(t, ctx); i = t.end; continue; }
    }
    if (s[i] === '<' && s[i + 1] === '/' && /[A-Z]/.test(s[i + 2] || '')) {
      const close = s.slice(i).match(/^<\/[A-Z][\w.]*\s*>/);
      if (close) { i += close[0].length; continue; }
    }
    out += s[i++];
  }
  s = out;
  // HTML: drop media, keep inner text of everything else
  s = s.replace(/<(img|video|iframe|source|audio)\b[^>]*>/gi, '').replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(?:[a-z][\w-]*)(?:\s[^<>]*)?\/?>/g, '');
  s = s.replace(/\{%[\s\S]*?%\}/g, ''); // devsite template tags
  // markdown links → text, images → nothing
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[\s*\]\([^)]*\)/g, '').replace(/\[((?:[^[\]]|\[[^\]]*\])+)\]\((?:[^()]|\([^)]*\))*\)/g, '$1');
  s = s.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n');
  return s.replace(/\u0000(\d+)\u0000/g, (_, k) => codes[+k]);
}

export function cleanMarkdown(md, ctx = {}) {
  return fences(nl(md)).map((p) => (p.code ? p.text : cleanProse(p.text, ctx))).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ---------------------------------------------------------------- chunking

// blocks = paragraphs, but a fenced code block is one block (never split inside code unless it alone exceeds MAX)
function blocks(text) {
  const out = [];
  for (const p of fences(text)) {
    if (p.code) out.push(p.text);
    else out.push(...p.text.split(/\n\s*\n/));
  }
  return out.map((b) => b.replace(/^\n+|\n+$/g, '')).filter((b) => b.trim());
}

function pack(text) {
  if (text.length <= MAX) return [text];
  const out = []; let cur = '';
  for (const b of blocks(text)) {
    // a short lead-in (heading, one sentence) stays with the oversized block after it instead of becoming a stub
    if (cur && cur.length + b.length + 2 > MAX && !(b.length > MAX && cur.length < SMALL)) { out.push(cur); cur = ''; }
    cur = cur ? cur + '\n\n' + b : b;
  }
  if (cur) out.push(cur);
  // a single block over MAX (huge code sample / table): split on line boundaries;
  // a code fence cut in two is closed at the end of a part and reopened (same info string) in the next
  return out.flatMap((t) => {
    if (t.length <= MAX) return [t];
    const parts = []; let c = ''; let open = null; // info line of the currently open fence
    const RESERVE = 40; // room for the closing / reopening fence lines
    const LIM = MAX - RESERVE - 80; // a reopened fence line may precede the piece
    const lines = t.split('\n').flatMap((l) => (l.length <= LIM ? [l] : l.match(new RegExp(`[\\s\\S]{1,${LIM}}`, 'g'))));
    for (const line of lines) {
      if (c && c.length + line.length + 1 > MAX - RESERVE) {
        parts.push(open ? c + '\n' + open.replace(/^(\s*(`{3,}|~{3,})).*$/, '$1') : c);
        c = open || '';
      }
      c = c ? c + '\n' + line : line.slice(0, MAX - RESERVE);
      const f = line.match(/^\s*(`{3,}|~{3,})/);
      if (f) open = open ? null : line;
    }
    if (c) parts.push(c);
    return parts;
  });
}

// sections at ## / ### (outside code); breadcrumb kept as `section`
export function chunkDoc(md) {
  const secs = []; let cur = { path: [], lines: [] }; const stack = [];
  for (const p of fences(md)) {
    if (p.code) { cur.lines.push(p.text); continue; }
    for (const line of p.text.split('\n')) {
      const h = line.match(/^(#{1,3})\s+(.+?)\s*#*\s*$/);
      if (h) {
        if (cur.lines.join('').trim()) secs.push(cur);
        const lvl = h[1].length;
        while (stack.length && stack[stack.length - 1].lvl >= lvl) stack.pop();
        stack.push({ lvl, text: h[2].replace(/\*\*/g, '').replace(/`/g, '') });
        cur = { path: stack.map((x) => x.text), lines: [line] };
      } else cur.lines.push(line);
    }
  }
  if (cur.lines.join('').trim()) secs.push(cur);
  // merge small sections forward (same page)
  const merged = [];
  for (const s of secs.map((x) => ({ path: x.path, text: x.lines.join('\n').trim() }))) {
    const prev = merged[merged.length - 1];
    if (prev && prev.text.length < SMALL && prev.text.length + s.text.length + 2 <= MAX) { prev.text += '\n\n' + s.text; continue; }
    merged.push({ ...s });
  }
  return merged.flatMap((s) => pack(s.text).map((text) => ({ section: s.path.join(' › '), text })))
    .filter((c) => c.text.replace(/^#+\s.*$/gm, '').trim().length >= MIN);
}

// ---------------------------------------------------------------- per-source readers

function walk(dir, keep) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).sort().flatMap((name) => {
    const p = join(dir, name);
    if (name.startsWith('.') || name.startsWith('_')) return [];
    return statSync(p).isDirectory() ? walk(p, keep) : keep(name) ? [p] : [];
  });
}
const md = (n) => /\.mdx?$/.test(n);
const slugOf = (rel) => rel.replace(/\.mdx?$/, '').replace(/(^|\/)index$/, '');

// Expo: page + its <APISection> JSON (same SDK version); JSON files are recorded as dependencies
function expoDocs(version, dir) {
  const isCurrent = version === 'current';
  const sdk = isCurrent ? String(Math.max(...Object.keys(SRC.sources.expo.versions).filter((v) => /^\d+$/.test(v)).map(Number))) : version;
  const dataDir = join(RAW, 'expo', sdk, 'docs/public/static/data', `v${sdk}.0.0`);
  const pagesRoot = isCurrent ? join(dir, 'docs/pages') : join(dir, 'docs/pages/versions', `v${version}.0.0`);
  return walk(pagesRoot, md).map((f) => {
    const rel = relative(pagesRoot, f);
    const raw = readFileSync(f, 'utf8');
    const { fm, body } = splitFrontmatter(raw);
    const deps = [];
    const apiSection = (tag) => {
      const m = tag.match(/packageName=(?:"([^"]+)"|\{\s*\[([^\]]*)\]\s*\})/);
      const pkgs = m ? (m[1] ? [m[1]] : strings(m[2])) : [];
      const apiName = attr(tag, 'apiName');
      return pkgs.map((pkg) => {
        const jf = join(dataDir, `${pkg}.json`);
        if (!existsSync(jf)) { warn(`expo@${version} ${rel}: no TypeDoc JSON for ${pkg}`); return ''; }
        const j = readFileSync(jf, 'utf8');
        deps.push({ path: relative(join(RAW, 'expo', sdk), jf), sha256: sha256(j) });
        return renderTypedoc(JSON.parse(j), { packageName: pkg, apiName });
      }).join('\n\n');
    };
    const head = [fm.description, fm.platforms && `Platforms: ${strings(fm.platforms).join(', ') || fm.platforms}`].filter(Boolean).join('\n\n');
    const text = cleanMarkdown((head ? head + '\n\n' : '') + body, { fm, apiSection });
    const path = isCurrent ? slugOf(rel) : `versions/v${version}.0.0/${slugOf(rel)}`;
    return { doc_path: rel, title: fm.title || fm.sidebar_title || slugOf(rel), url: `https://docs.expo.dev/${path}${path ? '/' : ''}`, raw, text, deps, kind: 'guide' }; // chunk-level kind becomes 'api' inside the rendered API reference
  });
}

function rnDocs(version, dir) {
  const root = join(dir, 'website/versioned_docs', `version-${version}`);
  const latest = Object.keys(SRC.sources.rn.versions).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop();
  return walk(root, md).map((f) => {
    const rel = relative(root, f);
    const raw = readFileSync(f, 'utf8');
    const { fm, body } = splitFrontmatter(raw);
    const id = fm.slug ? fm.slug.replace(/^\//, '') : (rel.includes('/') ? dirname(rel) + '/' : '') + (fm.id || slugOf(rel).split('/').pop());
    return { doc_path: rel, title: fm.title || fm.sidebar_label || id, url: `https://reactnative.dev/docs/${version === latest ? '' : version + '/'}${id}`, raw, text: cleanMarkdown(body), deps: [], kind: 'guide' };
  });
}

function rnfbDocs(version, dir) {
  const root = join(dir, 'docs');
  return walk(root, md).flatMap((f) => {
    const rel = relative(root, f);
    const raw = readFileSync(f, 'utf8');
    const { fm, body } = splitFrontmatter(raw);
    if (fm.redirect && !body.trim()) return []; // e.g. auth/index.mdx → /auth/usage: a redirect stub, not a page
    const text = cleanMarkdown((fm.description ? fm.description + '\n\n' : '') + body);
    return [{ doc_path: rel, title: fm.title || slugOf(rel), url: `https://rnfirebase.io/${slugOf(rel)}`, raw, text, deps: [], kind: /^migrating-to/.test(rel) ? 'migration' : 'guide' }];
  });
}

function firebaseRefDocs(version, dir) {
  const root = join(dir, 'docs-devsite');
  return walk(root, (n) => n.endsWith('.md')).map((f) => {
    const rel = relative(root, f);
    const raw = readFileSync(f, 'utf8');
    const body = nl(raw).replace(/^(Project|Book|page_type):.*\n/gm, '').replace(/\{% comment %\}[\s\S]*?\{% endcomment %\}/g, '');
    const title = body.match(/^# (.+)$/m)?.[1]?.trim() || slugOf(rel);
    return { doc_path: rel, title, url: `https://firebase.google.com/docs/reference/js/${rel.replace(/\.md$/, '')}`, raw, text: cleanMarkdown(body.replace(/^# .+$/m, '')), deps: [], kind: 'api' };
  });
}

// Firebase guides: keep prose + JS tabs; drop other-language tabs (Swift, Kotlin, Dart, Unity, server SDKs...)
const NON_JS = /^(Swift|Objective-C|Kotlin|Kotlin\+KTX|Java|Android|Dart|Flutter|C\+\+|Unity|Python|Go|PHP|C#|Ruby|Node\.js|REST|Admin|Server client libraries|iOS\+?|Apple|Kotlin Multiplatform)(?=$|[\s(:])/i;
const NAMESPACED_CODE = /import firebase\b|require\(['"]firebase['"]\)|\bfirebase\.(?:initializeApp|app|auth|firestore|database|storage|functions|messaging|analytics|appCheck|remoteConfig|performance)\(|\b(?:db|firestore|database|storage|auth|ref|\w+Ref)\.(?:collection|doc|ref|child|where|orderBy|limit|onSnapshot|signInWith\w+|createUserWith\w+|put|getDownloadURL)\(/;
export function firebaseGuideFilter(text) {
  // Language tabs are headings of level 3 or 5 ("### Web", "##### Swift", "### Kotlin", "##### Node.js"...).
  // Any heading of level 2, 3 or 5 starts a new tab/section and re-decides; level 4/6 inherit.
  const lines = nl(text).split('\n'); const out = []; let skip = false; let inCode = false; let webTab = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) inCode = !inCode;
    const h = !inCode && line.match(/^(#{2,6})\s+(.+?)\s*$/);
    if (h && [2, 3, 5].includes(h[1].length)) {
      const isWeb = /^Web$/i.test(h[2]);
      if (!isWeb && !NON_JS.test(h[2])) webTab = 0; // a real section heading resets the modular/namespaced pairing
      skip = NON_JS.test(h[2]) || /^AI prompt for AI assistance$/i.test(h[2]);
      if (skip) continue;
      if (isWeb) {
        // 1) the namespaced tab carries the "Learn more about the tree-shakeable modular Web API" note;
        // 2) else the code: namespaced calls methods on firebase/db objects, modular imports functions from firebase/<pkg>;
        // 3) else position: the site lists Web tabs in pairs, modular first.
        let j = i + 1; while (j < lines.length && !/^#{2,5}\s/.test(lines[j])) j++;
        const tab = lines.slice(i + 1, j).join('\n');
        const modular = /(?:from\s+|require\()\s*['"]firebase\/[\w-]+['"]/.test(tab) && !/import firebase\b/.test(tab);
        const ns = /modular-version/.test(tab) || NAMESPACED_CODE.test(tab) || (!modular && webTab % 2 === 1);
        webTab++;
        out.push(`${h[1]} Web (${ns ? 'namespaced API, v8' : 'modular API'})`);
        continue;
      }
    }
    if (!skip) out.push(line);
  }
  return out.join('\n').replace(/^> Documentation index:.*$/m, '');
}

function firebaseGuideDocs(version, dir, def) {
  const log = JSON.parse(readFileSync(join(dir, '.fetch_log.json'), 'utf8'));
  return log.filter((e) => e.status === 200).map((e) => {
    const raw = readFileSync(join(dir, e.path), 'utf8');
    let md = nl(raw);
    if (e.path.startsWith('reference/js/v8/')) {
      // "# - [firebase](..).\n- [storage](..).\n- UploadMetadata" breadcrumb → the qualified name; drop the "## Index" nav list
      md = md.replace(/^# - [\s\S]*?\n\n/, (m) => '`' + m.split('\n').map((l) => l.replace(/^#?\s*-\s*/, '').replace(/\[([^\]]+)\]\([^)]*\)/, '$1').replace(/\.$/, '').trim()).filter(Boolean).join('.') + '`\n\n')
        .replace(/^## Index\n[\s\S]*?(?=^## )/m, '');
    }
    const cleaned = cleanMarkdown(firebaseGuideFilter(md)).replace(/^> \[!NOTE\]\n> Learn\n> more about the tree-shakeable modular Web API and its advantages over the namespaced API\.\n?/gm, '');
    return { doc_path: e.path, title: (def.titles?.[e.url] || e.path).replace(/ \| JavaScript SDK$/, ''), url: e.url.replace(/\.md\.txt$/, ''), raw, text: cleaned, deps: [], kind: version === '8' || e.path.startsWith('reference/') ? 'api' : 'guide', fetched_at: e.fetched_at };
  });
}

const READERS = { expo: expoDocs, rn: rnDocs, rnfb: rnfbDocs, 'firebase-ref': firebaseRefDocs, 'firebase-guides': firebaseGuideDocs };

// ---------------------------------------------------------------- main

function main() {
  mkdirSync(OUT, { recursive: true });
  const chunkLines = []; const docLines = []; const manifest = { freeze_date: SRC.freeze_date, built_at: new Date().toISOString(),
    chunking: { max_chars: MAX, min_chars: MIN, merge_below: SMALL, split_at: '## and ###, code fences kept whole' }, sources: {} };
  for (const [source, def] of Object.entries(SRC.sources)) {
    manifest.sources[source] = { license: def.license, ...(def.code_license && { code_license: def.code_license }), repo: def.repo || def.site, versions: {} };
    for (const [version, v] of Object.entries(def.versions)) {
      const dir = join(RAW, source, version);
      if (!existsSync(join(dir, '.pin'))) { warn(`${source}@${version}: not fetched`); continue; }
      const docs = READERS[source](version, dir, v);
      let nChunks = 0, nChars = 0; const vh = createHash('sha256');
      for (const d of docs) {
        const doc_sha256 = sha256(d.raw);
        const chunks = chunkDoc(d.text);
        if (!chunks.length) { warn(`${source}@${version} ${d.doc_path}: no chunks (${d.text.length} chars after cleaning)`); }
        docLines.push(JSON.stringify({ source, version, doc_path: d.doc_path, url: d.url, title: d.title, kind: d.kind, doc_sha256, deps: d.deps,
          git_sha: v.git_sha ?? null, fetched_at: d.fetched_at ?? null, n_chunks: chunks.length, chars: d.text.length }));
        chunks.forEach((c, i) => {
          const rec = {
            id: `${source}@${version}:${d.doc_path}#${i}`, source, version, doc_path: d.doc_path, url: d.url, title: d.title, section: c.section,
            kind: /^API reference/.test(c.section) ? 'api' : d.kind, text: c.text,
            git_sha: v.git_sha ?? null, fetched_at: d.fetched_at ?? null, doc_sha256, sha256: sha256(c.text),
            license: def.license, release_date: v.release_date ?? null,
          };
          vh.update(rec.sha256);
          chunkLines.push(JSON.stringify(rec)); nChunks++; nChars += c.text.length;
        });
      }
      manifest.sources[source].versions[version] = { git_sha: v.git_sha ?? null, tag: v.tag, release_date: v.release_date ?? null,
        docs: docs.length, chunks: nChunks, chars: nChars, chunks_sha256: vh.digest('hex') };
      console.log(`${source.padEnd(16)} ${version.padEnd(8)} docs ${String(docs.length).padStart(4)}  chunks ${String(nChunks).padStart(5)}  chars ${String(nChars).padStart(8)}`);
    }
  }
  const chunksText = chunkLines.join('\n') + '\n';
  writeFileSync(join(OUT, 'chunks.jsonl'), chunksText);
  writeFileSync(join(OUT, 'docs.jsonl'), docLines.join('\n') + '\n');
  const uniq = new Set(chunkLines.map((l) => JSON.parse(l).sha256));
  manifest.totals = { docs: docLines.length, chunks: chunkLines.length, unique_chunk_texts: uniq.size, chars: chunkLines.reduce((a, l) => a + JSON.parse(l).text.length, 0),
    chunks_jsonl_sha256: sha256(chunksText) };
  manifest.warnings = warnings;
  writeFileSync(join(ROOT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`total: ${docLines.length} docs, ${chunkLines.length} chunks (${uniq.size} unique texts), warnings ${warnings.length}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
