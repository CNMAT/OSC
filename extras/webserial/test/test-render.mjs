/* The panels' drawing, driven under node.

   test-panels.mjs proves the capability model and stops at @@CORE-END@@,
   where the page's drawing starts. This runs the board-less page's whole
   script against a stub document, as test-serial-close.mjs does, with one
   difference: the tables it checks are fakes that keep the rows the page
   writes into them. Packets go in through feedFrame(), the path every
   received packet takes, built with the page's own encoder.

   What it checks: a panel whose rows follow an announced count draws one row
   per unit. Today that is enc. ADDRESSES.md gives `/enq/enc [<i>]` a count
   and `/enc <i i>…` a position and a delta per encoder; before the panel
   read the count, a board announcing `/enq/enc 7` showed encoder 0 alone.
   feedFrame() catches a drawing error and logs it, so every scenario also
   checks that nothing was logged as a render or model error; and the page's
   text is checked for what a stub cannot show: the enc rows are a <table>,
   as vectorRows() needs, and the one rule hiding a bar is theirs.
   test/mutants-render.mjs grades these checks by mutation.

   Run: node test/test-render.mjs   (or `make test`). No dependencies. */

import { readFileSync } from "node:fs";

const PAGE = new URL("../oscuino.html", import.meta.url);

let html;
try { html = readFileSync(PAGE, "utf8"); }
catch { console.log("\nNo generated oscuino.html. Run `make generate` first.\n"); process.exit(1); }
const script = html.split(/<script>/)[1].split(/<\/script>/)[0];

let pass = 0, fail = 0;
const ok = (label, cond, detail = "") => {
  if (cond) { pass++; console.log(`  ok   ${label}`); }
  else { fail++; console.log(`  FAIL ${label}${detail ? "\n       " + detail : ""}`); }
};
const eq = (label, a, b) => ok(label, JSON.stringify(a) === JSON.stringify(b),
                               `${JSON.stringify(a)}\n       != ${JSON.stringify(b)}`);

// Everything but the tables under test: a Proxy that takes any property, call
// or iteration, remembers what is assigned to it and does nothing else
// (test-serial-close.mjs's stub).
const stub = () => {
  const own = {};
  return new Proxy(function () {}, {
    get: (_, k) => k in own ? own[k]
                 : k === Symbol.iterator ? function* () {}
                 : k === Symbol.toPrimitive ? () => ""
                 : k === "then" ? undefined : stub(),
    set: (_, k, v) => { own[k] = v; return true; },
    apply: () => stub(),
    construct: () => stub(),
  });
};

// A <table> as vectorRows() uses one: rows, insertRow(), deleteRow(), and
// three cells a row, the last holding the bar's <i>.
const fakeTable = () => {
  const rows = [];
  return {
    rows,
    insertRow() {
      const cells = [0, 1, 2].map(() => ({ textContent: "", querySelector: () => ({ style: {} }) }));
      const row = { cells, set innerHTML(_) {} };
      rows.push(row);
      return row;
    },
    deleteRow(i) { rows.splice(i < 0 ? rows.length + i : i, 1); },
  };
};

// The page, freshly loaded, with `rows` as its enc table.
function board() {
  const rows = fakeTable();
  const byId = new Map([["encRows", rows]]);
  const doc = stub();
  doc.getElementById = id => { if (!byId.has(id)) byId.set(id, stub()); return byId.get(id); };
  // logLine() puts its text in a text node: keep them all, to find errors.
  const logged = [];
  doc.createTextNode = text => { logged.push(String(text)); return stub(); };
  const navigator = { serial: { addEventListener() {}, requestPort: async () => null, getPorts: async () => [] } };
  const page = new Function("document", "navigator", "location", "window",
                            "setInterval", "requestAnimationFrame", "ResizeObserver",
                            "getComputedStyle", "matchMedia", "localStorage",
    script + "\nreturn { feedFrame, encodeBundle, encodeMessage };")(
    doc, navigator, { search: "", protocol: "http:", hostname: "localhost" }, stub(),
    () => 0, () => 0, stub(), stub(), stub(), stub());
  const hello = (name, enqLines) => page.feedFrame(page.encodeBundle(
    [page.encodeMessage("/enq", [name]), ...enqLines.map(([a, args]) => page.encodeMessage(a, args))]));
  const feed = (address, args) => page.feedFrame(page.encodeMessage(address, args));
  const shape = () => String(doc.getElementById("encShape").textContent);
  const shown = () => rows.rows.map(r => [r.cells[0].textContent, r.cells[1].textContent]);
  const errors = () => logged.filter(t => /^(render|model): |^decode failed/.test(t));
  return { hello, feed, shape, shown, errors };
}

console.log("\nA board announcing seven encoders, the FM-1's count");
{
  const b = board();
  b.hello("SevenKnobs", [["/enq/enc", [7]]]);
  eq("the shape names seven encoders", b.shape(), "7 encoders");
  eq("one row per encoder before any reading",
     b.shown(), [0, 1, 2, 3, 4, 5, 6].map(i => [`enc ${i}`, "–"]));
  const v = [0, 1, 2, 3, 4, 5, 6].flatMap(i => [10 * i - 30, i - 3]);
  b.feed("/enc", v);
  eq("each row shows its own position and delta",
     b.shown(), [0, 1, 2, 3, 4, 5, 6].map(i => [`enc ${i}`, `position ${10 * i - 30}  delta ${i - 3}`]));
  // A hello resets the capabilities but keeps the last readings (applyPacket),
  // so the rows follow the last /enc until a new one arrives, as pot's do.
  b.hello("TwoKnobs", [["/enq/enc", [2]]]);
  eq("a second hello re-reads the count", b.shape(), "2 encoders");
  b.feed("/enc", [3, 1, 4, -1]);
  eq("a reading with fewer pairs drops the rows it no longer has",
     b.shown(), [["enc 0", "position 3  delta 1"], ["enc 1", "position 4  delta -1"]]);
  eq("no render or model error logged", b.errors(), []);
}

console.log("\nA board that leaves the count out, as every example board does");
{
  const b = board();
  b.hello("OneKnob", [["/enq/enc", []]]);
  eq("the shape names one encoder", b.shape(), "1 encoder");
  b.feed("/enc", [5, -1]);
  eq("one row, its position and delta", b.shown(), [["enc 0", "position 5  delta -1"]]);
  eq("and no error logged", b.errors(), []);
}

console.log("\nWhat a stub cannot show: the enc rows' element and style");
{
  ok("the enc rows are a <table>, whose insertRow() vectorRows() needs",
     /<table\b[^>]*\bid="encRows"/.test(html));
  const css = html.split(/<style>/)[1].split(/<\/style>/)[0].replace(/\/\*[\s\S]*?\*\//g, "");
  const hiding = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter(m => m[1].includes(".bar") && /display\s*:\s*none/.test(m[2])).map(m => m[1].trim());
  eq("the one rule hiding a bar is the enc rows' (a position and a delta have no level)",
     hiding, ["#encRows .bar"]);
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
