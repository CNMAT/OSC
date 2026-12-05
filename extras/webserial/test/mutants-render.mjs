/* Grades test-render.mjs by mutation: each mutant breaks one thing the enc
   panel needs, in a scratch copy of the board-less page the test reads. The
   test must fail on every one, at the check named beside it, and the
   unmutated copy must pass, so a failure below is the mutant's and not the
   copy's.

   Run: node test/mutants-render.mjs   No dependencies. */

import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = new URL("../../../", import.meta.url).pathname;
const TEST = "extras/webserial/test/test-render.mjs";
const HTML = "extras/webserial/oscuino.html";

const MUTANTS = [
  // name, the check that must fail, the page's text, what replaces it
  ["RENDER.enc throws after it has drawn", "no render or model error logged",
   "delta ${v[2 * i + 1]}`), 0);", "delta ${v[2 * i + 1]}`), 0); null.x;"],
  ["SETUP.enc throws after it has drawn", "no render or model error logged",
   'vectorRows($("encRows"), indexLabels("enc", n), null, 0); },',
   'vectorRows($("encRows"), indexLabels("enc", n), null, 0); null.x; },'],
  ["RENDER has no enc", "each row shows its own position and delta",
   "  enc(m) {\n    const v = m.values.enc;", "  encGone(m) {\n    const v = m.values.enc;"],
  ["SETUP.enc ignores the announced count", "the shape names seven encoders",
   "enc(p) { const n = p[0] | 0 || 1;", "enc(p) { const n = 1;"],
  ["the enc rows' bar rule removed",
   "the one rule hiding a bar is the enc rows' (a position and a delta have no level)",
   "  #encRows .bar { display: none; }   /* a position and a delta: no level to draw */\n", ""],
  ["the bar rule widened to every panel's bars",
   "the one rule hiding a bar is the enc rows' (a position and a delta have no level)",
   "#encRows .bar { display: none; }", ".bar { display: none; }"],
  ["the enc rows a <div>, which has no insertRow()",
   "the enc rows are a <table>, whose insertRow() vectorRows() needs",
   '<table class="kv" id="encRows"></table>', '<div class="kv" id="encRows"></div>'],
];

function copyTree(dir) {
  for (const f of [TEST, HTML]) {
    mkdirSync(join(dir, f, ".."), { recursive: true });
    copyFileSync(join(ROOT, f), join(dir, f));
  }
}
const run = dir => spawnSync(process.execPath, [join(dir, TEST)], { encoding: "utf8", timeout: 30000 });

let bad = 0;
const control = mkdtempSync(join(tmpdir(), "render-control-"));
copyTree(control);
const c = run(control);
console.log(`${c.status === 0 ? "ok  " : "FAIL"}  unmutated copy passes`);
if (c.status !== 0) bad++;
rmSync(control, { recursive: true });

for (const [name, check, from, to] of MUTANTS) {
  const dir = mkdtempSync(join(tmpdir(), "render-mutant-"));
  copyTree(dir);
  const p = join(dir, HTML), s = readFileSync(p, "utf8");
  const n = s.split(from).length - 1;
  if (n !== 1) {
    console.log(`FAIL  ${name}: mutation site found ${n} times, not once`);
    bad++; rmSync(dir, { recursive: true }); continue;
  }
  writeFileSync(p, s.replace(from, to));
  const r = run(dir);
  const caught = r.status !== 0 && r.stdout.includes(`  FAIL ${check}`);
  console.log(`${caught ? "ok  " : "FAIL"}  ${name}  ${caught ? "<- " : "NOT CAUGHT at "}${check}` +
              (r.status === null ? ` (${r.signal})` : ""));
  if (!caught) bad++;
  rmSync(dir, { recursive: true });
}
console.log(`\n${MUTANTS.length} mutants; ${bad ? bad + " problem(s): FAIL" : "all caught, control passes"}`);
if (bad) process.exit(1);
