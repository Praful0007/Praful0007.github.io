/* Run: node test.js */
const assert = require("node:assert"), T = require("./engine.js");
const near = (a, b, t, w) => assert(Math.abs(a - b) <= t, `${w}: ${a} is not within ${t} of ${b}`);
const P = T.fit();
P.forEach((p, i) => { const s = T.DECK.shifts[i], A = T.ASSUME;
  near(T.failRate(p.slip, A.high * A.seen, p.other), s.high, 1e-6, "high compliance"); near(T.failRate(p.slip, A.low * A.seen, p.other), s.low, 1e-6, "low compliance"); });
near(T.expected({}).fail, .1567, .0005, "baseline");
// Simulated batches agree with the formula, for several plans
for (const f of [{}, { checklist: 1 }, { checklist: 1, markers: 1, qr: 1 }, { sensor: 1, lab: 1 }]) {
  const pl = T.plant(f, null, 5), n = 60000; let k = 0, h = 0; for (let i = 0; i < n; i++) { const b = pl.next(); k += b.fail; h += b.hidden; }
  near(k / n, T.expected(f).fail, .006, "simulated failure rate"); near(h / n, T.expected(f).hidden, .008, "simulated hidden share"); }
near(T.limits(.156, 40).ucl, .328, .001, "p-chart limit");
assert(T.expected({ checklist: 1 }).fail > .10, "compliance alone should miss the target");
console.log("All checks passed");
if (process.argv.includes("--table")) {
  console.log(P); for (const low of [.4, .5, .6, .7, .8]) console.log("low =", low, T.expected({}, { low }), "full plan", T.expected({ checklist: 1, markers: 1, qr: 1 }, { low }).fail.toFixed(3));
  for (const f of [{}, { checklist: 1 }, { markers: 1 }, { qr: 1 }, { checklist: 1, markers: 1 }, { checklist: 1, markers: 1, qr: 1 }, { checklist: 1, markers: 1, qr: 1, lab: 1 }, { sensor: 1 }, { checklist: 1, markers: 1, qr: 1, lab: 1, sensor: 1 }]) {
    const e = T.expected(f), b = T.expected({}); console.log(Object.keys(f).join("+") || "baseline", (100 * e.fail).toFixed(1), "screen", (100 * e.screen).toFixed(1), "hidden", (100 * e.hidden).toFixed(1), "save", Math.round((b.fail - e.fail) * 40 * 52 * 2500), "weeks to prove", T.weeksToProve(b.fail, e.fail, 40), "min", T.roundMinutes(f)); } }
