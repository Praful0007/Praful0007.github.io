/* Racquet Buddy digital model: racquet and ball physics, a virtual sensor, and the
   algorithm that works back from sensor readings to the shot. SI units; x is metres
   from the butt end, y is metres off the long axis. */
(function (root) {
"use strict";
const D2R = Math.PI / 180, G = 9.81;

const SPORTS = {
  tennis: { name: "Tennis", M: .300, L: .685, cm: .325, Isw: .0320, Ip: .0014, m: .058, Tc: .005, e: .875,
    head: { x: .53, a: .165, b: .125 }, throat: .36, node: .53, fv: 150, tv: .015, part: .12, ball: "ball",
    strokes: { forehand: ["Forehand", 24, .33, 18], backhand: ["Backhand", 22, .35, 18], serve: ["Serve", 36, .28, 0], volley: ["Volley", 11, .5, 18] } },
  badminton: { name: "Badminton", M: .088, L: .675, cm: .300, Isw: .0092, Ip: .00012, m: .0052, Tc: .0015, e: .74,
    head: { x: .565, a: .11, b: .088 }, throat: .43, node: .565, fv: 60, tv: .02, part: .12, ball: "shuttle",
    strokes: { clear: ["Clear", 33, .18, 5], smash: ["Smash", 45, .15, 5], drive: ["Drive", 27, .22, 12], drop: ["Drop", 17, .22, 5] } }
};

function rng(a) {
  const u = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  u.n = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  return u;
}

/* Rigid body with point masses added at given positions */
function body(sp, adds) {
  let M = sp.M, mx = sp.M * sp.cm, I0 = sp.Isw - sp.M * (sp.cm - .1) ** 2 + sp.M * sp.cm ** 2;
  for (const [m, x] of adds) { M += m; mx += m * x; I0 += m * x * x; }
  const cm = mx / M;
  return { M, cm, I: I0 - M * cm * cm, Isw: I0 - M * cm * cm + M * (cm - .1) ** 2 };
}
const inHead = (sp, x, y) => ((x - sp.head.x) / sp.head.a) ** 2 + (y / sp.head.b) ** 2 <= 1;

/* Ball leaves before the handle can react, so the racquet is treated as free */
function acor(sp, B, x, y) {
  const b = x - B.cm, Me = 1 / (1 / B.M + b * b / B.I + y * y / sp.Ip);
  const e = sp.e * (1 - .12 * Math.min(1, ((x - sp.node) / .16) ** 2));
  return (e * Me - sp.m) / (Me + sp.m);
}
function impact(sp, B, sw, x, y) {
  const V = sw.vb + sw.w * x, eA = acor(sp, B, x, y), out = eA * sw.vin + (1 + eA) * V;
  return { V, eA, out, J: sp.m * (sw.vin + out) };
}
/* Head speed V at the string centre; fh is the share supplied by the moving hand */
const swing = (sp, V, fh, vin) => ({ V, vb: V * fh, w: V * (1 - fh) / sp.head.x, vin });

function best(sp, B, sw) {
  let o = { out: 0 };
  for (let x = sp.head.x - sp.head.a; x <= sp.head.x + sp.head.a; x += .005) { const r = impact(sp, B, sw, x, 0); if (r.out > o.out) o = { out: r.out, x }; }
  return o;
}

const handMass = F => .05 + .002 * F, handTwist = F => 2e-4 + 2e-6 * F;

/* Grip force, N: relaxed level, then a squeeze peaking `lead` seconds before contact,
   with an optional loosening just before contact */
function gripAt(g, t) {
  const p = g.base + (g.peak - g.base) * Math.exp(-(((t + g.lead) / .05) ** 2) / 2);
  return Math.max(1, p * (1 - g.loosen / (1 + Math.exp(-(t + .022) / .005))));
}

/* hw: gyro (deg/s), acc (g), fs (Hz), mass (kg), at ("butt"|"throat"), cal (0|1) */
function shot(sp, stroke, V, vin, hit, grip, hw, u) {
  const r = rawShot(sp, stroke, V, vin, hit, grip, hw, u), c = calibration(sp, hw), h = sp.head, f = features(sp, r.est);
  const dot = w => w.reduce((q, v, i) => q + v * (f[i] - (i ? c.mu[i] : 0)) / c.sd[i], 0);
  r.est.x = Math.max(h.x - h.a, Math.min(h.x + h.a, dot(c.x)));
  r.est.y = Math.max(-h.b, Math.min(h.b, dot(c.y)));
  return r;
}
/* What the learning step sees. Swing speed says how hard the blow should be, so the
   jumps in motion are compared with it. */
const features = (sp, e) => { const v = Math.max(3, e.V); return [1, e.x, e.y, Math.abs(e.y), e.J / (sp.m * v), e.dW / v, e.dV / v, e.dT / v, Math.abs(e.dT) / v, e.grip / 50, v / 30]; };
/* Onboarding step: known hits across all strokes train a ridge regression for this
   racquet and sensor. Seeds are separate from every test below. */
const cals = new Map(), CAL = 200;
function calibration(sp, hw) {
  const key = [sp.name, hw.gyro, hw.acc, hw.fs, hw.mass, hw.at].join();
  if (!cals.has(key)) {
    const u = rng(90210), st = Object.keys(sp.strokes), X = [], Y = [[], []];
    for (let i = 0; i < CAL; i++) {
      const h = randomHit(sp, u, [0, 0], .5), k = st[i % st.length], s = sp.strokes[k], g = { base: 20, peak: 40 + 50 * u(), lead: 0, loosen: u() < .3 ? .5 * u() : 0 };
      X.push(features(sp, rawShot(sp, k, s[1] * (1 + .1 * u.n()), s[3] * (1 + .25 * u.n()), h, g, hw, u).est)); Y[0].push(h.x); Y[1].push(h.y);
    }
    const p = X[0].length, mu = X[0].map((_, j) => X.reduce((q, r) => q + r[j], 0) / CAL), sd = X[0].map((_, j) => j ? Math.sqrt(X.reduce((q, r) => q + (r[j] - mu[j]) ** 2, 0) / CAL) || 1 : 1);
    const Z = X.map(r => r.map((v, j) => j ? (v - mu[j]) / sd[j] : 1));
    const solve = y => {
      const A = mu.map((_, a) => [...mu.map((_, b) => Z.reduce((q, r) => q + r[a] * r[b], 0) + (a === b && a ? .5 : 0)), Z.reduce((q, r, i) => q + r[a] * y[i], 0)]);
      for (let a = 0; a < p; a++) { let m = a; for (let b = a + 1; b < p; b++) if (Math.abs(A[b][a]) > Math.abs(A[m][a])) m = b; [A[a], A[m]] = [A[m], A[a]]; for (let b = 0; b < p; b++) if (b !== a) { const f = A[b][a] / A[a][a]; for (let c = a; c <= p; c++) A[b][c] -= f * A[a][c]; } }
      return A.map((r, a) => r[p] / r[a]);
    };
    cals.set(key, { mu, sd, x: solve(Y[0]), y: solve(Y[1]) });
  }
  return cals.get(key);
}
function rawShot(sp, stroke, V, vin, hit, grip, hw, u) {
  const xd = hw.at === "throat" ? sp.throat : 0, B = body(sp, [[hw.mass, xd]]);
  const sw = swing(sp, V, sp.strokes[stroke][2], vin), im = impact(sp, B, sw, hit.x, hit.y), top = best(sp, B, sw);
  const F0 = gripAt(grip, 0), mh = handMass(F0) * (1 + .15 * u.n()), H = body(sp, [[hw.mass, xd], [mh, .07]]);
  const Ip = sp.Ip + handTwist(F0) * (1 + .15 * u.n());
  const b = hit.x - H.cm, dW = -im.J * b / H.I, dV = -im.J * (1 / H.M + b * (xd - H.cm) / H.I), dT = im.J * hit.y / Ip;
  const vib = -im.J * sp.part * (hit.x - sp.node) / .15 / sp.M * (xd ? .4 : 1) * .5;
  const tr = Math.min(.09, 2.2 / V), t0 = -.35, t1 = .12, dt = 1e-4, N = Math.round((t1 - t0) / dt);
  const env = t => t < 0 ? Math.exp(-((t / tr) ** 2) / 2) : Math.exp(-((t / (1.4 * tr)) ** 2) / 2);
  const S = t => t <= 0 ? 0 : t >= sp.Tc ? 1 : (1 - Math.cos(Math.PI * t / sp.Tc)) / 2;
  const vd0 = sw.vb + sw.w * xd, gr = hw.gyro * D2R, ar = hw.acc * G;
  const gw = 1 + .01 * u.n(), ga = 1 + .015 * u.n(), ba = .06 * G * u.n(), bw = .5 * D2R * u.n(), gf = 1 + (hw.cal ? .05 : .15) * u.n();
  const n = Math.max(1, Math.round(1 / hw.fs / dt)), Ts = n * dt, off = Math.floor(u() * n);
  const out = { t: [], w: [], tw: [], a: [], f: [] }; let cw = 0, ct = 0, ca = 0, cf = 0, k = 0, clipW = false, clipT = false, clipA = false, pv = null, lag = grip.base, peakA = 0;
  for (let i = -off; i < N; i++) {
    const t = t0 + i * dt, s = S(t), q = Math.max(0, t);
    const w = sw.w * env(t) + dW * s * Math.exp(-q / .08), tt = dT * s * Math.exp(-q / .02);
    const v = vd0 * env(t) + dV * s * Math.exp(-q / .08) + (t > 0 ? vib * Math.exp(-t / sp.tv) * Math.sin(2 * Math.PI * sp.fv * t) : 0);
    const a = pv === null ? 0 : (v - pv) / dt; pv = v;
    if (Math.abs(w) > gr) clipW = true; if (Math.abs(tt) > gr) clipT = true; if (Math.abs(a) > ar) clipA = true; if (Math.abs(a) > peakA) peakA = Math.abs(a);
    lag += (gripAt(grip, t) - lag) * dt / .004;
    cw += Math.max(-gr, Math.min(gr, w)); ct += Math.max(-gr, Math.min(gr, tt)); ca += Math.max(-ar, Math.min(ar, a)); cf += lag;
    if (++k === n) {
      out.t.push(t - Ts / 2); out.w.push(cw / n * gw + bw + .8 * D2R * u.n()); out.tw.push(ct / n * gw + bw + .8 * D2R * u.n());
      out.a.push(ca / n * ga + ba + .05 * G * u.n()); out.f.push(Math.max(0, cf / n * gf * (1 + .03 * u.n())));
      cw = ct = ca = cf = k = 0;
    }
  }
  return { sp, sw, im, B, best: top, hit, samples: out, Ts, xd, F0, peakG: peakA / G, clip: { swing: clipW, twist: clipT, acc: clipA },
    twistDps: Math.abs(dT) / D2R, swingDps: sw.w / D2R, loss: 1 - im.out / top.out, est: estimate(sp, out, Ts, xd, hw) };
}

/* Works only from the samples and the known racquet: no access to the true shot */
function estimate(sp, s, Ts, xd, hw) {
  const n = s.t.length; let i0 = 2, sc = -1;
  for (let i = 3; i < n - 3; i++) {
    const v = Math.abs(s.a[i] - s.a[i - 1]) / (4 * G) + Math.abs(s.tw[i] - s.tw[i - 1]) / 4 + Math.abs(s.w[i] - 2 * s.w[i - 1] + s.w[i - 2]) / 4;
    if (v > sc) { sc = v; i0 = i; }
  }
  // Walk back to the first disturbed sample
  while (i0 > 3 && (Math.abs(s.a[i0 - 1] - s.a[i0 - 2]) > 1.2 * G || Math.abs(s.tw[i0 - 1]) > .6)) i0--;
  const pre = Math.max(3, Math.round(.015 / Ts)), post = Math.max(1, Math.ceil(sp.Tc / Ts)), a0 = Math.max(0, i0 - pre);
  const line = arr => { // straight-line fit to the samples before contact
    let sx = 0, sy = 0, xx = 0, xy = 0, c = 0; for (let i = a0; i < i0; i++) { const x = i - i0; sx += x; sy += arr[i]; xx += x * x; xy += x * arr[i]; c++; }
    const m = (c * xy - sx * sy) / (c * xx - sx * sx || 1), k = (sy - m * sx) / c; return x => k + m * x;
  };
  const lw = line(s.w), la = line(s.a), j1 = Math.min(n - 1, i0 + post), w0 = lw(0);
  const nPost = Math.max(1, Math.round(.004 / Ts)); let wp = 0, c = 0;
  for (let i = j1; i < Math.min(n, j1 + nPost); i++) { wp += s.w[i] - lw(0); c++; }
  const undo = Math.exp((sp.Tc / 2 + c * Ts / 2 + Ts / 2) / .08);
  const dW = wp / c * undo;
  let dV = 0; for (let i = i0; i <= j1; i++) dV += (s.a[i] - la(0)) * Ts;
  let dT = 0; for (let i = i0; i <= Math.min(n - 1, j1 + 1); i++) if (Math.abs(s.tw[i]) > Math.abs(dT)) dT = s.tw[i];
  dT *= 1 + .5 * (Ts + sp.Tc / 2) / .02;
  const f = s.f[Math.min(n - 1, i0)], H = body(sp, [[hw.mass, xd], [handMass(f), .07]]), Ip = sp.Ip + handTwist(f);
  let b = H.I / (H.M * (dV / dW - (xd - H.cm)));
  const lo = sp.head.x - sp.head.a, hi = sp.head.x + sp.head.a;
  let x = H.cm + b; if (!isFinite(x)) x = sp.head.x; x = Math.max(lo, Math.min(hi, x)); b = x - H.cm;
  // Two readings of the same blow, weighted by how strongly each one shows it
  const kw = b / H.I, kv = 1 / H.M + b * (xd - H.cm) / H.I, J = Math.max(1e-3, -(dW * kw * .04 + dV * kv) / (kw * kw * .04 + kv * kv));
  const y = Math.max(-sp.head.b, Math.min(sp.head.b, dT * Ip / J));
  let vd = 0; for (let i = 0; i < i0; i++) vd += s.a[i] * Ts;
  const V = vd - w0 * xd + w0 * sp.head.x, at = q => { let z = 0, c = 0; for (let i = 0; i < n; i++) if (s.t[i] - s.t[i0] >= q[0] && s.t[i] - s.t[i0] <= q[1]) { z += s.f[i]; c++; } return c ? z / c : f; };
  let pk = 0; for (let i = 0; i < n; i++) if (s.f[i] > s.f[pk]) pk = i;
  const before = at([-.07, -.045]), now = at([-.006, .006]);
  // Highest short average in the run-up, so one noisy sample cannot look like a loosening grip
  let hi2 = now; for (let q = -.07; q <= -.018; q += .006) hi2 = Math.max(hi2, at([q - .006, q + .006]));
  return { t: s.t[i0], V, x, y, J, dW, dV, dT, grip: now, before, peak: s.f[pk], drop: 1 - now / Math.max(1, hi2), lead: s.t[i0] - s.t[pk], points: Math.round(.4 / Ts) * 10 };
}

/* Which part of the strings: centre, tip, throat or side */
function zone(sp, x, y) {
  const u = (x - sp.head.x) / sp.head.a, v = y / sp.head.b;
  if (u * u + v * v < .36 ** 2) return "centre";
  if (Math.abs(v) > Math.abs(u)) return "side";
  return u > 0 ? "tip" : "throat";
}

/* Shots spread over the strings the way an amateur's might be */
function randomHit(sp, u, c, s) {
  for (;;) { const x = sp.head.x + sp.head.a * (c[0] + s * u.n()), y = sp.head.b * (c[1] + s * u.n()); if (((x - sp.head.x) / sp.head.a) ** 2 + (y / sp.head.b) ** 2 < .85) return { x, y }; }
}
const calm = { base: 20, peak: 60, lead: 0, loosen: 0 };

function bench(sportKey, stroke, V, hw, n, seed) {
  const sp = SPORTS[sportKey], u = rng(seed), ev = [], ed = []; let ok = 0, cs = 0, ca = 0, ct = 0, near = 0;
  for (let i = 0; i < n; i++) {
    const h = randomHit(sp, u, [0, 0], .38), v = V * (1 + .08 * u.n()), r = shot(sp, stroke, v, sp.strokes[stroke][3] * (1 + .25 * u.n()), h, calm, hw, u);
    ev.push(Math.abs(r.est.V / v - 1)); const d = Math.hypot(r.est.x - h.x, r.est.y - h.y); ed.push(d); if (d < .03) near++;
    if (zone(sp, r.est.x, r.est.y) === zone(sp, h.x, h.y)) ok++;
    if (r.clip.swing) cs++; if (r.clip.acc) ca++; if (r.clip.twist) ct++;
  }
  const q = (a, p) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))];
  return { speedErr: q(ev, .5), locErr: q(ed, .5), loc90: q(ed, .9), near: near / n, zone: ok / n, clipSwing: cs / n, clipAcc: ca / n, clipTwist: ct / n, points: Math.round(.4 * hw.fs) * 10 };
}

/* Sensor-to-video offset per stroke, ms. method: arrival | clock | match */
function sync(method, fps, n, seed) {
  const u = rng(seed), T = 1000 / fps, o = [], bias = T / Math.sqrt(12) / Math.sqrt(20) * u.n();
  for (let i = 0; i < n; i++) {
    const clock = method === "arrival" ? 30 * u() - 10 * Math.log(1 - u()) : method === "clock" ? 4 * u.n() : bias + 1 * u.n();
    const slip = u() < .1 ? (u() < .5 ? -T : T) : 0; // video picks the wrong frame one time in ten
    o.push(Math.abs(clock + (u() - .5) * T + slip));
  }
  o.sort((a, b) => a - b); return { all: o, p50: o[n >> 1], p95: o[Math.floor(.95 * n)], in30: o.filter(x => x <= 30).length / n };
}

const api = { SPORTS, rng, body, acor, impact, swing, best, inHead, gripAt, shot, estimate, zone, randomHit, bench, sync, calm };
if (typeof module !== "undefined" && module.exports) module.exports = api; else root.RB = api;
})(typeof self !== "undefined" ? self : this);
