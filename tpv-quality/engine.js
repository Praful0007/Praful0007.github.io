/* TPV extrusion quality model. One batch = one 8-hour shift on one line.
   Each hour the filter screen may slip out of line; the hourly round may catch it.
   The lab samples pellets in hour 2 and fails the batch above 10 defects per strip. */
(function (root) {
"use strict";
const DECK = {
  batches: 40, costPerFail: 2500, target: .10, weeks: 12,
  // Failure rates by shift, read from the project's stratified chart
  shifts: [{ high: .12, low: .15, all: .13 }, { high: .15, low: .21, all: .18 }, { high: .14, low: .18, all: .16 }],
  failed: [5, 7, 6, 8, 5, 7, 6, 7, 5, 6, 7, 6],
  minutes: { critical: 6, admin: 8, searching: 4 }
};
const ASSUME = { high: .95, low: .60, seen: .50, seenMarkers: .90, qr: .98, checklist: .95, lab: .30, sensor: .90 };
const COST = { checklist: 3100, markers: 500, qr: 1500, lab: 2000, sensor: 15000 };

function rng(a) { return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/* Long-run chance that the screen is out of line in a given hour.
   slip: chance per hour of slipping. fix: chance per hour that it is caught. */
const askew = (slip, fix) => slip / (1 - (1 - fix) * (1 - slip));
const failRate = (slip, fix, other) => { const a = askew(slip, fix); return a + (1 - a) * other; };

/* For each shift, find the slip rate and the other-cause rate that reproduce both
   the high- and low-compliance failure rates. */
function fit(assume) {
  const A = Object.assign({}, ASSUME, assume);
  return DECK.shifts.map(s => {
    const other = slip => { const a = askew(slip, A.high * A.seen); return (s.high - a) / (1 - a); };
    let lo = 0, hi = .5; // failure at low compliance rises with slip once high compliance is matched
    while (askew(hi, A.high * A.seen) > s.high) hi *= .98;
    for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (failRate(m, A.low * A.seen, other(m)) < s.low) lo = m; else hi = m; }
    const slip = (lo + hi) / 2;
    return { slip, other: Math.max(0, other(slip)), lowShare: (s.all - s.high) / (s.low - s.high) };
  });
}

/* fixes: {checklist, markers, qr, lab, sensor} */
function settings(fixes, assume) {
  const A = Object.assign({}, ASSUME, assume), f = fixes || {};
  const seen = f.markers ? A.seenMarkers : A.seen, sensor = f.sensor ? A.sensor : 0;
  const comply = f.qr ? A.qr : f.checklist ? A.checklist : null; // null: mix of high and low, as found
  const catchRate = c => 1 - (1 - c * seen) * (1 - sensor);
  return { A, seen, sensor, comply, catchRate, otherScale: f.lab ? 1 - A.lab : 1 };
}
function expected(fixes, assume, fitted) {
  const S = settings(fixes, assume), P = fitted || fit(assume);
  let fail = 0, screen = 0, hidden = 0;
  P.forEach(p => {
    const modes = S.comply === null ? [[1 - p.lowShare, S.A.high], [p.lowShare, S.A.low]] : [[1, S.comply]];
    for (const [w, c] of modes) {
      const fix = S.catchRate(c), a = askew(p.slip, fix), q = p.other * S.otherScale;
      fail += w * (a + (1 - a) * q) / 3; screen += w * a / 3;
      // Screen in line at the hour-2 sample, other causes absent, then out of line in hours 3 to 8
      hidden += w * (1 - a) * (1 - q) * (1 - Math.pow(1 - p.slip, 6)) / 3;
    }
  });
  return { fail, screen, other: fail - screen, hidden };
}

/* One batch, hour by hour. `state` carries the screen position between batches on a line. */
function batch(state, shift, S, P, u) {
  const p = P[shift], c = S.comply === null ? (u() < p.lowShare ? S.A.low : S.A.high) : S.comply, hours = [];
  let sampled = false, late = 0;
  for (let h = 1; h <= 8; h++) {
    if (!state.askew && u() < p.slip) state.askew = true;
    const was = state.askew, round = u() < c, seen = u() < S.seen, sens = u() < S.sensor;
    if (h === 2) sampled = was; if (h > 2 && was) late++;
    const caught = was && ((round && seen) || sens);
    if (caught) state.askew = false;
    hours.push({ h, askew: was, round, caught, by: caught ? (round && seen ? "round" : "sensor") : null });
  }
  const q = p.other * S.otherScale, r = u();
  const other = !sampled && r < q, fail = sampled || other;
  // Average defects per strip: spread chosen so that the failing share is exactly the modelled one
  const defects = fail ? 10.2 + -3 * Math.log(1 - u()) : 2 + 8 * Math.pow(u(), .8);
  return { shift, hours, fail, cause: sampled ? "screen" : other ? "other" : null, defects, hidden: !fail && late > 0, late, low: c === S.A.low && S.comply === null };
}
function plant(fixes, assume, seed) {
  const S = settings(fixes, assume), P = fit(assume), u = rng(seed), lines = [{ askew: false }, { askew: false }];
  for (let i = 0; i < 30; i++) lines.forEach(l => batch(l, i % 3, S, P, u)); // settle in
  let n = 0; return { next() { const line = n % 2, shift = Math.floor(n / 2) % 3; n++; return Object.assign(batch(lines[line], shift, S, P, u), { line, n }); } };
}
function weeks(fixes, assume, n, seed) { const p = plant(fixes, assume, seed), o = []; for (let w = 0; w < n; w++) { let f = 0; for (let i = 0; i < DECK.batches; i++) if (p.next().fail) f++; o.push(f); } return o; }

const limits = (p, n) => { const s = 3 * Math.sqrt(p * (1 - p) / n); return { ucl: p + s, lcl: Math.max(0, p - s) }; };
/* Weeks of data needed before and after to confirm a change: 80% power, 5% two-sided */
const weeksToProve = (p, q, n) => p <= q ? Infinity : Math.ceil(2.8016 ** 2 * (p * (1 - p) + q * (1 - q)) / (p - q) ** 2 / n);
function roundMinutes(f) { const m = DECK.minutes; return m.critical + (f.checklist || f.qr ? m.admin * .25 : m.admin) + (f.markers ? m.searching * .25 : m.searching); }
const spend = f => Object.keys(COST).reduce((s, k) => s + (f[k] ? COST[k] : 0), 0);

const api = { DECK, ASSUME, COST, rng, askew, failRate, fit, settings, expected, plant, weeks, limits, weeksToProve, roundMinutes, spend };
if (typeof module !== "undefined" && module.exports) module.exports = api; else root.TPV = api;
})(typeof self !== "undefined" ? self : this);
