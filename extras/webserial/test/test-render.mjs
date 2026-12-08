/* The panels' drawing, driven under node.

   test-panels.mjs proves the capability model and stops at @@CORE-END@@,
   where the page's drawing starts. This runs the board-less page's whole
   script against a stub document, as test-serial-close.mjs does, with one
   difference: the tables it checks are fakes that keep the rows the page
   writes into them. Packets go in through feedFrame(), the path every
   received packet takes, built with the page's own encoder.

   What it checks: a panel whose parts follow an announced count draws one
   part per unit. Today that is enc, led and key. And that the volts panel
   asks and shows the answer.

   enc: ADDRESSES.md gives `/enq/enc [<i>]` a count and `/enc <i i>…` a
   position and a delta per encoder; before the panel read the count, a board
   announcing `/enq/enc 7` showed encoder 0 alone.

   led: `/enq/led [<i>]` takes a count too, and on a board with more than one
   LED, `/s/l/<n> <i>` sets LED n and is echoed on its own address. Before the
   panel read the count it had two buttons for `/s/l`, which sets every LED,
   and they sent nothing: their data-a attributes are wired only inside
   .chips. Each numbered button sends `/s/l/<n>` with the opposite of what the
   board last echoed for that LED, and is lit while that echo says on; there
   are buttons for the first 64 LEDs, as rgb has swatches for 64 pixels. A click
   goes out through the page's own send(), to a fake transport that keeps the
   bytes, which are read back with the page's own decoder.

   volts: `/enq/volts` takes no count; `/s/v` asks for the supply voltage and
   is answered `/s/v <f>`, the 2012 address kept as led keeps `/s/l`
   (ADDRESSES.md). The panel had the led pair's fault, its one button's data-a
   outside .chips, so it sent nothing; and applyPacket dropped the reply, as
   /s is no panel's root, so RENDER.volts never drew one. The button now
   sends `/s/v` and the reply is shown in volts; another /s reply, such as
   `/s/m` micros, is not.

   key: `/enq/key <i>` counts the keys, and the board sends events, not
   readings: `/key <n> <vel>` as key n lands, velocity 1..127, `/key <n> 0`
   as it is released, `/key/p <n> <p>` a held key's pressure, 0..127
   (ADDRESSES.md). The panel has a cell per key, up to 128; a held key's cell
   is lit and shows its velocity under its number, and its pressure fills it
   from the bottom; a release darkens it and keeps the last velocity in its
   title. A hello forgets every held key, and so does a `/rate 0` echo: with
   the stream off the board drops key events, releases included. An event
   whose key or value is not an int lights nothing.

   feedFrame() catches a drawing error and logs it, so every scenario also
   checks that nothing was logged as a render or model error; and the page's
   text is checked for what a stub cannot show: the enc rows are a <table>,
   as vectorRows() needs, and the one rule hiding a bar is theirs; the led,
   volts and key panels hold every id their code looks up, and a lit LED button
   has a style; and no button carries data-a outside .chips, where alone the
   page wires data-a (a stub document has no selectors, so no click can show
   it). test/mutants-render.mjs grades these checks by mutation.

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

// A <button> the page makes: a stub, which keeps what is assigned to it, with
// a class list that keeps its classes.
const fakeButton = () => {
  const el = stub(), classes = new Set();
  el.style = {};
  el.classList = {
    add: c => { classes.add(c); },
    remove: c => { classes.delete(c); },
    contains: c => classes.has(c),
    toggle: (c, force = !classes.has(c)) => { force ? classes.add(c) : classes.delete(c); return !!force; },
  };
  return el;
};

// A box the page fills with appendChild() and empties with textContent = "".
const fakeBox = () => {
  const children = [];
  return {
    children,
    appendChild(c) { children.push(c); return c; },
    get textContent() { return ""; },
    set textContent(_) { children.length = 0; },
  };
};

// The page, freshly loaded, with `rows` as its enc table, `leds` as the box
// its numbered LED buttons go in and `keys` as the box of its key cells,
// connected to a transport that keeps every packet send() hands it.
function board() {
  const rows = fakeTable(), leds = fakeBox(), keys = fakeBox();
  const byId = new Map([["encRows", rows], ["ledEach", leds], ["keyDots", keys]]);
  const doc = stub();
  doc.getElementById = id => { if (!byId.has(id)) byId.set(id, stub()); return byId.get(id); };
  doc.createElement = tag => tag === "button" || tag === "span" ? fakeButton() : stub();
  // logLine() puts its text in a text node: keep them all, to find errors.
  const logged = [];
  doc.createTextNode = text => { logged.push(String(text)); return stub(); };
  const navigator = { serial: { addEventListener() {}, requestPort: async () => null, getPorts: async () => [] } };
  const page = new Function("document", "navigator", "location", "window",
                            "setInterval", "requestAnimationFrame", "ResizeObserver",
                            "getComputedStyle", "matchMedia", "localStorage",
    script + "\nreturn { feedFrame, encodeBundle, encodeMessage, decodePacket," +
             " connect: t => { transport = t; } };")(
    doc, navigator, { search: "", protocol: "http:", hostname: "localhost" }, stub(),
    () => 0, () => 0, stub(), stub(), stub(), stub());
  const sent = [];
  page.connect({ send: async bytes => { sent.push(bytes); } });
  const hello = (name, enqLines) => page.feedFrame(page.encodeBundle(
    [page.encodeMessage("/enq", [name]), ...enqLines.map(([a, args]) => page.encodeMessage(a, args))]));
  const feed = (address, args) => page.feedFrame(page.encodeMessage(address, args));
  const shape = () => String(doc.getElementById("encShape").textContent);
  const shown = () => rows.rows.map(r => [r.cells[0].textContent, r.cells[1].textContent]);
  const errors = () => logged.filter(t => /^(render|model): |^decode failed/.test(t));
  // What went out since the last look, one [address, ...values] per message.
  const flat = p => p.bundle ? p.packets.flatMap(flat) : [[p.address, ...p.args.map(a => a.value)]];
  const outbox = () => sent.splice(0).flatMap(bytes => flat(page.decodePacket(bytes)));
  // Click what a person would: a numbered LED button, or an element by id. A
  // button that is not there clicks nothing, so its check fails by itself.
  const press = i => { leds.children[i]?.onclick?.(); };
  const click = id => { doc.getElementById(id).onclick(); };
  const ledShape = () => String(doc.getElementById("ledShape").textContent);
  const ledNote = () => String(doc.getElementById("ledNote").textContent);
  const ledButtons = () => leds.children.map(b => [String(b.textContent), String(b.title)]);
  const lit = () => leds.children.flatMap((b, i) => b.classList.contains("on") ? [i] : []);
  const volts = () => String(doc.getElementById("voltsV").textContent);
  const keyShape = () => String(doc.getElementById("keyShape").textContent);
  const keyCells = () => keys.children.map(c => [String(c.textContent), String(c.title)]);
  const keysLit = () => keys.children.flatMap((c, i) => c.classList.contains("on") ? [i] : []);
  const keyFill = i => String(keys.children[i]?.style.boxShadow ?? "");
  return { hello, feed, shape, shown, errors, outbox, press, click, ledShape, ledNote, ledButtons, lit, volts,
           keyShape, keyCells, keysLit, keyFill };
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

console.log("\nA board announcing 41 LEDs, the FM-1's count");
{
  const b = board();
  b.hello("FortyOneLeds", [["/enq/led", [41]]]);
  eq("the led shape names 41 LEDs", b.ledShape(), "41 LEDs");
  eq("one numbered button per LED, titled with its own address",
     b.ledButtons(), Array.from({ length: 41 }, (_, i) => [String(i), "/s/l/" + i]));
  ok("the led note says a numbered button sends /s/l/<n>", b.ledNote().includes("/s/l/<n>"),
     JSON.stringify(b.ledNote()));
  eq("no LED lit before the board has echoed one", b.lit(), []);
  b.press(2);
  eq("LED 2's button sends /s/l/2 1 while nothing says LED 2 is on", b.outbox(), [["/s/l/2", 1]]);
  b.feed("/s/l/2", [1]);
  eq("the echo /s/l/2 1 lights LED 2 alone", b.lit(), [2]);
  b.press(2);
  eq("lit, LED 2's button sends /s/l/2 0", b.outbox(), [["/s/l/2", 0]]);
  b.feed("/s/l/2", [0]);
  eq("the echo /s/l/2 0 darkens it", b.lit(), []);
  b.feed("/s/l", [1]);
  eq("the echo /s/l 1 lights every LED, LED 2 included", b.lit(), Array.from({ length: 41 }, (_, i) => i));
  b.feed("/s/l/0", [0]);
  eq("then /s/l/0 0 darkens LED 0 alone", b.lit(), Array.from({ length: 40 }, (_, i) => i + 1));
  b.press(5);
  eq("lit by /s/l 1, LED 5's button sends /s/l/5 0", b.outbox(), [["/s/l/5", 0]]);
  b.click("ledAllOn");
  eq("the all-LEDs on button sends /s/l 1", b.outbox(), [["/s/l", 1]]);
  b.click("ledAllOff");
  eq("the all-LEDs off button sends /s/l 0", b.outbox(), [["/s/l", 0]]);
  b.hello("OneLed", [["/enq/led", [1]]]);
  eq("a second hello announcing one LED takes the numbered buttons away", b.ledButtons(), []);
  eq("and empties the led note", b.ledNote(), "");
  eq("the led panel logs no render or model error", b.errors(), []);
}

console.log("\nA board announcing more LEDs than the panel has buttons for");
{
  const b = board();
  b.hello("HundredLeds", [["/enq/led", [100]]]);
  eq("the led shape names all 100 LEDs", b.ledShape(), "100 LEDs");
  eq("buttons stop at LED 63, as rgb's swatches stop at pixel 63",
     b.ledButtons().map(([t]) => t), Array.from({ length: 64 }, (_, i) => String(i)));
  eq("drawing 64 of 100 LEDs logs no error", b.errors(), []);
}

console.log("\nA board that leaves the LED count out, as every example board does");
{
  const b = board();
  b.hello("OneLed", [["/enq/led", []]]);
  eq("the led shape names one LED", b.ledShape(), "1 LED");
  eq("no numbered button: a board with one LED answers only /s/l", b.ledButtons(), []);
  b.click("ledAllOn");
  eq("its all-LEDs on button sends /s/l 1", b.outbox(), [["/s/l", 1]]);
  eq("its led panel logs no error", b.errors(), []);
}

console.log("\nA board announcing volts, which keeps the 2012 /s/v");
{
  const b = board();
  b.hello("Volts", [["/enq/volts", []]]);
  b.click("voltsRead");
  eq("the volts button sends /s/v", b.outbox(), [["/s/v"]]);
  b.feed("/s/v", [{ type: "f", value: 3.3 }]);
  eq("the reply /s/v 3.3 shows 3.30 V", b.volts(), "3.30 V");
  b.feed("/s/m", [99]);
  eq("the reply /s/m 99, micros, leaves the volts shown", b.volts(), "3.30 V");
  eq("the volts panel logs no render or model error", b.errors(), []);
}

console.log("\nA board announcing 27 velocity-sensing keys, the FM-1's count");
{
  const b = board();
  b.hello("TwentySevenKeys", [["/enq/key", [27]]]);
  eq("the key shape names 27 keys", b.keyShape(), "27 keys");
  eq("one cell per key, numbered and titled with its number",
     b.keyCells(), Array.from({ length: 27 }, (_, i) => [String(i), "key " + i]));
  eq("no key lit before any event", b.keysLit(), []);
  b.feed("/key", [5, 100]);
  eq("a press at velocity 100 lights key 5 alone", b.keysLit(), [5]);
  eq("a held key shows its velocity under its number", b.keyCells()[5], ["5\n100", "key 5: velocity 100, pressure 0"]);
  eq("a press carries no pressure yet", b.keyFill(5), "");
  b.feed("/key/p", [5, 127]);
  eq("pressure 127 fills key 5 to the top", b.keyFill(5), "inset 0 -38px 0 rgba(6, 35, 31, .45)");
  eq("and its title says so", b.keyCells()[5][1], "key 5: velocity 100, pressure 127");
  b.feed("/key", [9, 40]);
  eq("a second key held: keys 5 and 9 lit", b.keysLit(), [5, 9]);
  b.feed("/key", [5, 0]);
  eq("the release of key 5 leaves key 9 alone lit", b.keysLit(), [9]);
  eq("a released key shows its number, its title the last velocity", b.keyCells()[5], ["5", "key 5: velocity 100, pressure 0"]);
  eq("and its pressure fill is gone", b.keyFill(5), "");
  b.feed("/key", [27, 100]);
  eq("an event for a key the board did not announce lights nothing", b.keysLit(), [9]);
  b.feed("/key", ["3", 100]);
  b.feed("/key", [4, "100"]);
  eq("an event whose key or velocity is a string lights nothing", b.keysLit(), [9]);
  b.feed("/rate", [0]);
  eq("the /rate 0 echo shows every key up", b.keysLit(), []);
  b.feed("/key", [9, 40]);
  b.hello("TwentySevenKeys", [["/enq/key", [27]]]);
  eq("a second hello lights no key", b.keysLit(), []);
  eq("the key panel logs no render or model error", b.errors(), []);
}

console.log("\nA board announcing more keys than the panel has cells for");
{
  const b = board();
  b.hello("TwoHundredKeys", [["/enq/key", [200]]]);
  eq("the key shape names all 200 keys", b.keyShape(), "200 keys");
  eq("cells stop at key 127, MIDI's last note number",
     b.keyCells().map(([t]) => t), Array.from({ length: 128 }, (_, i) => String(i)));
  eq("drawing 128 of 200 keys logs no error", b.errors(), []);
}

console.log("\nWhat a stub cannot show: the enc rows' element and style, the led and volts panels' ids," +
            " the led style, where data-a is wired");
{
  ok("the enc rows are a <table>, whose insertRow() vectorRows() needs",
     /<table\b[^>]*\bid="encRows"/.test(html));
  const css = html.split(/<style>/)[1].split(/<\/style>/)[0].replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map(m => [m[1].trim(), m[2]]);
  const hiding = rules.filter(([sel, body]) => sel.includes(".bar") && /display\s*:\s*none/.test(body))
    .map(([sel]) => sel);
  eq("the one rule hiding a bar is the enc rows' (a position and a delta have no level)",
     hiding, ["#encRows .bar"]);
  // $() is getElementById, and a missing id is null in a browser, so a click
  // handler set on it would throw at load and stop the page's script.
  const led = (html.split('data-cap="led"')[1] || "").split('<div class="panel')[0];
  const ids = ["ledShape", "ledAllOn", "ledAllOff", "ledEach", "ledNote"];
  eq("the led panel holds every id its code looks up",
     ids.filter(id => !new RegExp(`\\bid="${id}"`).test(led)), []);
  ok("a lit LED button has a rule of its own that gives it a background",
     rules.some(([sel, body]) => sel.includes("#ledEach") && sel.includes(".on") && /background\s*:/.test(body)));
  const volts = (html.split('data-cap="volts"')[1] || "").split('<div class="panel')[0];
  eq("the volts panel holds every id its code looks up",
     ["voltsV", "voltsRead"].filter(id => !new RegExp(`\\bid="${id}"`).test(volts)), []);
  const key = (html.split('data-cap="key"')[1] || "").split('<div class="panel')[0];
  eq("the key panel holds every id its code looks up",
     ["keyShape", "keyDots"].filter(id => !new RegExp(`\\bid="${id}"`).test(key)), []);
  // The page wires data-a buttons in one loop, over ".chips button[data-a]";
  // a data-a button anywhere else sends nothing, as the led pair's did and
  // the volts button's did after it.
  const markup = html.split(/<script>/)[0];
  const chips = /<(div|span)\b[^>]*\bclass="chips"[^>]*>[\s\S]*?<\/\1>/g;
  const inChips = [...markup.matchAll(chips)]
    .flatMap(m => [...m[0].matchAll(/<button\b[^>]*\bdata-a="([^"]*)"/g)].map(b => b[1]));
  ok("the pin panel's /s/m, /s/d and /s/a chips are found inside .chips",
     ["/s/m", "/s/d", "/s/a"].every(a => inChips.includes(a)), JSON.stringify(inChips));
  eq("no data-a button outside .chips, where alone the page wires data-a",
     markup.replace(chips, "").match(/<button\b[^>]*\bdata-a\b[^>]*>/g) || [], []);
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
