/* Port of plant/engine.py. Keep the two in step: tests/test_parity.py compares them. */
(function (root) {
"use strict";
const COR = "Corrective", PRE = "Preventive", INS = "Inspection";

function mulberry32(a) {
  a >>>= 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const weibullLife = (u, b, eta, age) => eta * Math.pow(Math.pow(age / eta, b) - Math.log(1 - u), 1 / b);

function plantState(assets, up) {
  const stage = new Map();
  assets.forEach((a, i) => stage.set(a.stage, (stage.get(a.stage) || 0) + (up[i] ? a.cap : 0)));
  let rate = 1, limit = null;
  for (const [name, cap] of stage) if (cap < rate - 1e-12) { rate = cap; limit = name; }
  return [rate, limit];
}

function simulate(p, policy, seed) {
  const pol = Object.assign({}, p.policy, policy || {});
  const assets = p.assets, n = assets.length, m = p.causes.length, beta = p.beta, R = p.repair, horizon = p.horizon_h;
  const idx = assets.map((_, i) => i);
  const rng = idx.map(i => mulberry32(seed * 1009 + i * 7919));
  const eta = assets.map(a => beta.map((b, c) => p.eta_base_h[c] / Math.pow(p.cause_weight[a.type][c], 1 / b)));
  const age = idx.map(() => new Array(m).fill(0));
  const life = idx.map(i => beta.map((b, c) => weibullLife(rng[i](), b, eta[i][c], 0)));
  const up = new Array(n).fill(true);
  const crit = idx.map(i => 1 - plantState(assets, idx.map(k => k !== i))[0]);
  const pmInt = pol.pm_interval_h || Infinity, inInt = pol.inspection_interval_h || Infinity;
  const due = {
    [PRE]: idx.map(i => pmInt < Infinity ? pmInt * (i + 1) / n : Infinity),
    [INS]: idx.map(i => inInt < Infinity ? inInt * (i + 0.5) / n : Infinity)
  };
  const step = { [PRE]: pmInt, [INS]: inInt };
  const pending = { [PRE]: new Array(n).fill(false), [INS]: new Array(n).fill(false) };
  const lastPm = new Array(n).fill(0), down = new Array(n).fill(0), lostBy = {};
  const queue = [], active = [], jobs = [], rates = [[0, 1, null]];
  let t = 0, lost = 0;
  const sigma = Math.sqrt(Math.log(1 + R.cv * R.cv));

  function hours(i, mean) {
    const z = Math.sqrt(-2 * Math.log(1 - rng[i]())) * Math.cos(2 * Math.PI * rng[i]());
    return mean * Math.exp(sigma * z - sigma * sigma / 2);
  }
  function newJob(i, kind, cause) {
    let reported = -1;
    if (kind === COR) {
      const r1 = rng[i](), r2 = rng[i]();
      reported = r1 < p.diagnosis_accuracy ? cause : Math.floor(r2 * m);
    }
    const job = { n: jobs.length, asset: i, kind, cause, reported, created: t, start: null, end: null,
      hours: 0, cost: 0, since_pm: t - lastPm[i], queue: queue.length, found: [] };
    jobs.push(job); queue.push(job);
  }
  function start(job) {
    const i = job.asset, kind = job.kind;
    const base = R.corrective_mean_h * R.type_factor[assets[i].type];
    let delay = 0, h;
    if (kind === COR) {
      delay = p.dispatch_max_h * rng[i]();
      h = hours(i, base * R.cause_factor[job.cause]);
    } else if (kind === PRE) {
      h = hours(i, base * R.pm_ratio);
    } else {
      h = hours(i, base * R.inspection_ratio);
      for (let c = 0; c < m; c++) {
        const hit = rng[i]() < p.detect_prob;
        if (hit && beta[c] > 1 && life[i][c] - age[i][c] < p.pf_window_h) {
          job.found.push(c);
          h += hours(i, base * R.cause_factor[c] * R.planned_fix_ratio);
        }
      }
    }
    const k = p.cost;
    job.hours = h;
    job.cost = k.callout + h * (k.rate_min + (k.rate_max - k.rate_min) * rng[i]());
    job.start = t + delay; job.end = t + delay + h;
    up[i] = false; active.push(job);
  }
  function finish(job) {
    const i = job.asset, kind = job.kind;
    for (const c of kind === COR ? [job.cause] : job.found) {
      age[i][c] = 0; life[i][c] = weibullLife(rng[i](), beta[c], eta[i][c], 0);
    }
    if (kind === PRE) {
      for (let c = 0; c < m; c++) {
        age[i][c] *= 1 - pol.pm_effectiveness;
        life[i][c] = weibullLife(rng[i](), beta[c], eta[i][c], age[i][c]);
      }
      lastPm[i] = t;
    }
    if (kind !== COR) { pending[kind][i] = false; while (due[kind][i] <= t) due[kind][i] += step[kind]; }
    up[i] = true;
  }
  function nextJob() {
    let best = null, key = null;
    for (const j of queue) {
      if (j.kind !== COR && !up[j.asset]) continue;
      const k = [j.kind === COR ? 0 : 1, pol.dispatch === "criticality" ? -crit[j.asset] : 0, j.n];
      if (!key || k[0] < key[0] || (k[0] === key[0] && (k[1] < key[1] || (k[1] === key[1] && k[2] < key[2])))) { best = j; key = k; }
    }
    return best;
  }

  for (;;) {
    let tn = horizon, ev = null;
    for (const j of active) if (j.end < tn) { tn = j.end; ev = ["end", j]; }
    for (let i = 0; i < n; i++) {
      if (up[i]) for (let c = 0; c < m; c++) {
        const f = t + Math.max(0, life[i][c] - age[i][c]);
        if (f < tn) { tn = f; ev = ["fail", i, c]; }
      }
      for (const kind of [PRE, INS]) if (!pending[kind][i] && due[kind][i] < tn) { tn = Math.max(t, due[kind][i]); ev = ["due", i, kind]; }
    }
    const dt = tn - t, last = rates[rates.length - 1], cut = (1 - last[1]) * dt;
    lost += cut;
    if (last[2]) lostBy[last[2]] = (lostBy[last[2]] || 0) + cut;
    for (let i = 0; i < n; i++) { if (up[i]) for (let c = 0; c < m; c++) age[i][c] += dt; else down[i] += dt; }
    t = tn;
    if (!ev) break;
    if (ev[0] === "end") { active.splice(active.indexOf(ev[1]), 1); finish(ev[1]); }
    else if (ev[0] === "fail") { up[ev[1]] = false; newJob(ev[1], COR, ev[2]); }
    else { pending[ev[2]][ev[1]] = true; newJob(ev[1], ev[2], -1); }
    while (active.length < pol.technicians) {
      const j = nextJob(); if (!j) break;
      queue.splice(queue.indexOf(j), 1); start(j);
    }
    const s = plantState(assets, up), l = rates[rates.length - 1];
    if (s[0] !== l[1] || s[1] !== l[2]) rates.push([t, s[0], s[1]]);
  }

  const done = jobs.filter(j => j.start !== null), sum = (a, f) => a.reduce((x, j) => x + f(j), 0);
  const corr = done.filter(j => j.kind === COR), count = {};
  for (const k of [COR, PRE, INS]) count[k] = done.filter(j => j.kind === k).length;
  const maint = sum(done, j => j.cost);
  return {
    jobs: done, rates, down, lost_by: lostBy, count, events: done.length, hands_on_h: sum(done, j => j.hours),
    wait_h: sum(corr, j => j.start - j.created), maint_cost: maint, lost_h: lost, output: 1 - lost / horizon,
    lost_cost: lost * pol.lost_rate_usd_h, total_cost: maint + lost * pol.lost_rate_usd_h,
    by_cause: p.causes.map((_, c) => corr.filter(j => j.cause === c).length)
  };
}

/* Work-order risk score: logistic regression exported by plant/risk.py */
function riskScore(model, p, job) {
  let z = model.intercept;
  const add = k => { z += model.coef[k] || 0; };
  add("type_" + p.assets[job.asset].type);
  add("kind_" + job.kind);
  add("cause_" + (job.reported < 0 ? "None" : p.causes[job.reported]));
  z += model.coef.since_pm_100h * job.since_pm / 100 + model.coef.queue * job.queue;
  return 1 / (1 + Math.exp(-z));
}

const api = { simulate, riskScore, mulberry32 };
if (typeof module !== "undefined" && module.exports) module.exports = api; else root.PlantEngine = api;
})(typeof self !== "undefined" ? self : this);
