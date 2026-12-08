/* Grades test-render.mjs by mutation: each mutant breaks one thing the enc,
   led, volts or key panel needs, in a scratch copy of the board-less page the test
   reads. The test must fail on every one, at the check named beside it, and
   the unmutated copy must pass, so a failure below is the mutant's and not
   the copy's.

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
  ["SETUP.led ignores the announced count", "the led shape names 41 LEDs",
   "led(p) {\n    const n = p[0] | 0 || 1;", "led(p) {\n    const n = 1;"],
  ["a numbered LED button sends /s/l, every LED",
   "LED 2's button sends /s/l/2 1 while nothing says LED 2 is on",
   'send("/s/l/" + i, [ledOn(model, i) ? 0 : 1])', 'send("/s/l", [ledOn(model, i) ? 0 : 1])'],
  ["a numbered LED button always sends 1", "lit, LED 2's button sends /s/l/2 0",
   'send("/s/l/" + i, [ledOn(model, i) ? 0 : 1])', 'send("/s/l/" + i, [1])'],
  ["RENDER has no led", "the echo /s/l/2 1 lights LED 2 alone",
   '  led(m) {\n    for (const b of $("ledEach").children)',
   '  ledGone(m) {\n    for (const b of $("ledEach").children)'],
  ["an /s/l/<n> echo never reaches the model", "the echo /s/l/2 1 lights LED 2 alone",
   "else model.leds.each[+led[1]] = v[0] ?? null;", "else {}"],
  ["an /s/l echo keeps the per-LED echoes before it",
   "the echo /s/l 1 lights every LED, LED 2 included",
   "model.leds = { all: v[0] ?? null, each: {} };", "model.leds.all = v[0] ?? null;"],
  ["the /s/l echo outranks LED n's own", "then /s/l/0 0 darkens LED 0 alone",
   "!!(m.leds.each[i] ?? m.leds.all)", "!!(m.leds.all ?? m.leds.each[i])"],
  ["SETUP.led draws a button for every LED, past 64",
   "buttons stop at LED 63, as rgb's swatches stop at pixel 63",
   'i < Math.min(n, 64); i++) {\n        const b = document.createElement("button");\n' +
   '        b.className = "swatch"; b.textContent = i; b.title = "/s/l/" + i;',
   'i < n; i++) {\n        const b = document.createElement("button");\n' +
   '        b.className = "swatch"; b.textContent = i; b.title = "/s/l/" + i;'],
  ["the led note left empty", "the led note says a numbered button sends /s/l/<n>",
   "$(\"ledNote\").textContent = \"A numbered button turns that LED alone on or off with /s/l/<n>; " +
   "it is lit while the board's last echo says on.\";",
   "$(\"ledNote\").textContent = \"\";"],
  ["the led note kept after a hello announcing one LED", "and empties the led note",
   '    } else {\n      $("ledNote").textContent = "";\n    }', "    }"],
  ["SETUP.led keeps the last hello's buttons",
   "a second hello announcing one LED takes the numbered buttons away",
   'const box = $("ledEach");\n    box.textContent = "";', 'const box = $("ledEach");'],
  ["SETUP.led throws after it has drawn", "the led panel logs no render or model error",
   "it is lit while the board's last echo says on.\";",
   "it is lit while the board's last echo says on.\"; null.x;"],
  ["the all-LEDs on button unwired", "the all-LEDs on button sends /s/l 1",
   '$("ledAllOn").onclick = () => send("/s/l", [1]);', ""],
  ["the all-LEDs off button sends 1", "the all-LEDs off button sends /s/l 0",
   '$("ledAllOff").onclick = () => send("/s/l", [0]);', '$("ledAllOff").onclick = () => send("/s/l", [1]);'],
  ["the LED buttons' box without its id", "the led panel holds every id its code looks up",
   '<div class="row" id="ledEach" style="margin-top:10px"></div>', '<div class="row" style="margin-top:10px"></div>'],
  ["the lit LED rule removed", "a lit LED button has a rule of its own that gives it a background",
   "  #ledEach .on { background: var(--accent); color: #06231f; border-color: var(--accent); }", ""],
  ["the volts button unwired", "the volts button sends /s/v",
   '$("voltsRead").onclick = () => send("/s/v");\n', ""],
  ["the volts button without its id", "the volts panel holds every id its code looks up",
   '<button id="voltsRead">/s/v</button>', "<button>/s/v</button>"],
  ["the volts button back on data-a, outside .chips",
   "no data-a button outside .chips, where alone the page wires data-a",
   '<button id="voltsRead">/s/v</button>', '<button data-a="/s/v" data-g="">/s/v volts</button>'],
  ["the pin panel's chips lose their class, which unwires /s/m, /s/d and /s/a",
   "the pin panel's /s/m, /s/d and /s/a chips are found inside .chips",
   '<div class="chips">\n      <button data-a="/s/m" data-g="">', '<div>\n      <button data-a="/s/m" data-g="">'],
  ["a /s/v reply never reaches the model", "the reply /s/v 3.3 shows 3.30 V",
   '    if (a === "/s/v") { model.values["s/v"] = v; updated.add("volts"); continue; }\n', ""],
  ["a /s/v reply redraws no panel", "the reply /s/v 3.3 shows 3.30 V",
   'model.values["s/v"] = v; updated.add("volts"); continue;', 'model.values["s/v"] = v; continue;'],
  ["RENDER has no volts", "the reply /s/v 3.3 shows 3.30 V",
   '  volts(m) { const v = m.values["s/v"] || m.values.volts;',
   '  voltsGone(m) { const v = m.values["s/v"] || m.values.volts;'],
  ["the /s/v case takes every /s reply", "the reply /s/m 99, micros, leaves the volts shown",
   'if (a === "/s/v") {', 'if (rootOf(a) === "s") {'],
  ["RENDER.volts throws after it has drawn", "the volts panel logs no render or model error",
   'if (v) $("voltsV").textContent = fmt(v[0], 2) + " V"; },',
   'if (v) $("voltsV").textContent = fmt(v[0], 2) + " V"; null.x; },'],
  ["SETUP.key ignores the announced count", "the key shape names 27 keys",
   'key(p) {\n    const n = p[0] | 0 || 1;', 'key(p) {\n    const n = 1;'],
  ["SETUP.key draws a cell for every key, past 128", "cells stop at key 127, MIDI's last note number",
   'i < Math.min(n, 128); i++)', 'i < n; i++)'],
  ["RENDER has no key", "a press at velocity 100 lights key 5 alone",
   '  key(m) {\n    [...$("keyDots").children]', '  keyGone(m) {\n    [...$("keyDots").children]'],
  ["a /key event never reaches the model", "a press at velocity 100 lights key 5 alone",
   'if (a === "/key" || a === "/key/p") {', 'if (false) {'],
  ["a held key shows only its number", "a held key shows its velocity under its number",
   's.textContent = on ? i + "\\n" + k.vel : String(i);', 's.textContent = String(i);'],
  ["/key/p not kept", "pressure 127 fills key 5 to the top",
   'if (a === "/key/p") k.p = x;', 'if (a === "/key/p") {}'],
  ["a release leaves the key held", "the release of key 5 leaves key 9 alone lit",
   'else Object.assign(k, { down: false, p: 0 });', 'else {}'],
  ["a release keeps the key's pressure", "a released key shows its number, its title the last velocity",
   'else Object.assign(k, { down: false, p: 0 });', 'else k.down = false;'],
  ["a hello keeps the last board's held keys", "a second hello lights no key",
   '      model.keys = {};      // held keys are the last board\'s, or from before its restart\n', ''],
  ["RENDER.key throws after it has drawn", "the key panel logs no render or model error",
   'rgba(6, 35, 31, .45)` : "";\n    });', 'rgba(6, 35, 31, .45)` : "";\n    }); null.x;'],
  ["a /key event's key and value taken without checking for ints",
   "an event whose key or velocity is a string lights nothing",
   "if (Number.isInteger(n) && n >= 0 && Number.isInteger(x)) {", "if (true) {"],
  ["the /rate 0 echo leaves held keys lit", "the /rate 0 echo shows every key up",
   "if (model.rate === 0) {", "if (false) {"],
  ["the key cells' box without its id", "the key panel holds every id its code looks up",
   '<div class="dots" id="keyDots"></div>', '<div class="dots"></div>'],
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
