#!/usr/bin/env node
// Precomputes the photo scramble (people/trevor-photo-scramble.html) so the page can play it
// straight away instead of simulating it in the viewer's browser.
//
// It runs the page's own physics code, but with far shorter steps than a browser could afford,
// and saves where every piece is 60 times per second of the show. The page downloads that file;
// if it can't, it falls back to simulating live as before.
//
//   node tools/precompute_scramble.js [steps per second] [untangle passes]
//
// Defaults: 3840 steps per second and 2 untangle passes (about a minute and a half).
// Writes people/trevor-photo-scramble.bin. Re-run it after changing the physics in the page.
//
// File format (little-endian), gzipped:
//   header  "SCRM", then uint32: version, N, FRAMES, FPS, HZ, seed, passes
//   body    for each frame, for x, y and angle in turn: N uint16 values, low bytes first then
//           high bytes. Each value is the change since the previous frame (mod 65536) of:
//             x, y   world units × 1000 as int16 (-32768 = not dropped in yet)
//             angle  turns × 65536 (mod 65536)

"use strict";
const fs = require("fs"), path = require("path"), zlib = require("zlib");

const HZ = +(process.argv[2] || 3840), PASSES = +(process.argv[3] || 2), SEED = 1;
const root = path.join(__dirname, "..");
const page = path.join(root, "people", "trevor-photo-scramble.html");
const out = path.join(root, "people", "trevor-photo-scramble.bin");

// The page's physics: everything in its script before the drawing code, with the step settings swapped.
let js = fs.readFileSync(page, "utf8").match(/<script>([\s\S]*?)<\/script>/)[1];
js = js.slice(0, js.indexOf("// ───────────────────────────── Drawing"));
const swap = (pattern, text) => { if (!pattern.test(js)) throw new Error("couldn't find " + pattern); js = js.replace(pattern, text); };
swap(/const HZ = \d+,/, `const HZ = ${HZ},`);
swap(/const UNTANGLE_PASSES = \d+;/, `const UNTANGLE_PASSES = ${PASSES};`);
const sim = new Function(js + "\nreturn { startPlanning, workOn, N, FRAMES, FPS, HZ, SHOW_STEPS, DUMP_STEPS, ROW_EVERY, STEPS_PER_FRAME };")();
for (const [name, v] of [["ROW_EVERY", sim.ROW_EVERY], ["STEPS_PER_FRAME", sim.STEPS_PER_FRAME]])
  if (!Number.isInteger(v)) throw new Error(`${name} isn't a whole number at ${HZ} steps per second`);

console.log(`Simulating ${sim.N} pieces at ${HZ} steps/s with ${PASSES} untangle passes…`);
const job = sim.startPlanning(SEED), started = Date.now();
let shown = -1;
while (!sim.workOn(job, 2000)) {
  const pct = Math.floor(job.world.step / (sim.SHOW_STEPS + sim.DUMP_STEPS) * 100);
  if (pct !== shown) { process.stdout.write(`\r  ${pct}%  (${((Date.now() - started) / 1000).toFixed(0)} s)`); shown = pct; }
}
console.log(`\r  done in ${((Date.now() - started) / 1000).toFixed(1)} s`);

// Quantize and encode the recording.
const rec = job.plan.recording, N = sim.N, F = sim.FRAMES;
const header = Buffer.alloc(32);
header.write("SCRM", 0, "ascii");
[1, N, F, sim.FPS, HZ, SEED, PASSES].forEach((v, k) => header.writeUInt32LE(v, 4 + k * 4));
const body = Buffer.alloc(F * 3 * N * 2), prev = new Uint16Array(3 * N), q = new Uint16Array(N);
const toPos = v => v < -500 ? 0x8000 : Math.max(-32767, Math.min(32767, Math.round(v * 1000))) & 0xFFFF;
const toTurn = a => Math.round(a / (2 * Math.PI) * 65536) & 0xFFFF;
let o = 0, worst = 0;
for (let f = 0; f < F; f++) {
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < N; i++) {
      const v = rec[(f * N + i) * 3 + c];
      if (c < 2 && v > -500) worst = Math.max(worst, Math.abs(v));
      const now = c < 2 ? toPos(v) : toTurn(v);
      q[i] = (now - prev[c * N + i]) & 0xFFFF;
      prev[c * N + i] = now;
    }
    for (let i = 0; i < N; i++) body[o + i] = q[i] & 0xFF;          // low bytes together, then high bytes:
    for (let i = 0; i < N; i++) body[o + N + i] = q[i] >> 8;        // they compress far better that way
    o += 2 * N;
  }
}
if (worst > 32.7) throw new Error(`a piece went ${worst.toFixed(1)} units out, past what the file can hold`);
const packed = zlib.gzipSync(Buffer.concat([header, body]), { level: 9 });
fs.writeFileSync(out, packed);
console.log(`Wrote ${path.relative(root, out)}: ${(packed.length / 1e6).toFixed(1)} MB (${((header.length + body.length) / 1e6).toFixed(1)} MB unpacked)`);
