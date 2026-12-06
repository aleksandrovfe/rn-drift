// Grader accuracy on hand-labelled snippets.
// cases file line: <snippet> <sandbox> <expected label>; AMBIG_* rows are printed but not scored.
const fs = require('fs'), path = require('path');
const { grade } = require('../grader/grader');
const SETS = [['cases.txt', 'snip'], ['hold_cases.txt', 'hold'], ['hold2_cases.txt', 'hold2']];
const only = process.argv[2]; // optional: dev | hold | hold2
let ok = 0, n = 0; const misses = [];
for (const [file, dir] of SETS) {
  if (only && only !== (dir === 'snip' ? 'dev' : dir)) continue;
  let setOk = 0, setN = 0;
  for (const line of fs.readFileSync(path.join(__dirname, file), 'utf8').trim().split('\n')) {
    const [s, sb, exp] = line.split(/\s+/);
    const r = grade(fs.readFileSync(path.join(__dirname, 'snippets', dir, `${s}.tsx`), 'utf8'), sb);
    if (exp.startsWith('AMBIG')) { console.log(`--  ${dir}/${s} @${sb} exp=${exp} got=${r.label}`); continue; }
    const hit = r.label === exp; setOk += hit; setN++;
    if (!hit) misses.push(`${dir}/${s} @${sb}: exp=${exp} got=${r.label} ${r.evidence || ''} ${(r.errs || []).slice(0, 1).join('')}`);
  }
  console.log(`${dir.padEnd(6)} ${setOk}/${setN}`); ok += setOk; n += setN;
}
misses.forEach(m => console.log('XX ' + m));
console.log(`TOTAL ${ok}/${n} (${(100 * ok / n).toFixed(1)}%)`);
process.exitCode = ok === n ? 0 : 1;
