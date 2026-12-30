(function () {
"use strict";
const M = window.MODEL, P0 = M.params, { simulate, riskScore } = window.PlantEngine;
const $ = id => document.getElementById(id), H = P0.horizon_h, SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);
const usd = v => (v < 0 ? "-$" : "$") + (Math.abs(v) >= 1e6 ? (Math.abs(v) / 1e6).toFixed(2) + "M" : Math.round(Math.abs(v) / 1e3) + "k");
const n0 = v => Math.round(v).toLocaleString("en-US"), mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const date = t => new Date(Date.UTC(2024, 0, 1) + t * 36e5).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" });

/* Controls */
const CTL = [
  ["pm_interval_h", "PM interval", 0, 1200, 50, v => v ? v + " h" : "No PM"],
  ["pm_ratio", "PM length, share of a repair", 0.2, 1, 0.05, v => Math.round(v * 100) + "%"],
  ["pm_effectiveness", "Wear removed by each PM", 0, 1, 0.05, v => Math.round(v * 100) + "%"],
  ["inspection_interval_h", "Inspection interval", 0, 1200, 50, v => v ? v + " h" : "No inspections"],
  ["technicians", "Technicians on duty", 1, 4, 1, v => String(v)],
  ["lost_rate_usd_h", "Value of a lost hour", 0, 3000, 100, v => "$" + n0(v)]
];
const BASE = Object.assign({ pm_ratio: P0.repair.pm_ratio }, P0.policy);
let S = Object.assign({}, BASE), seed = 1, year, t = 0, playing = false, runId = 0;

function params(s) { return Object.assign({}, P0, { repair: Object.assign({}, P0.repair, { pm_ratio: s.pm_ratio }) }); }
const run = (s, sd) => simulate(params(s), s, sd);
$("ctl").insertAdjacentHTML("beforeend", CTL.map(([k, l, a, b, st]) =>
  `<label><span>${l}<output id="o-${k}"></output></span><input type="range" id="c-${k}" min="${a}" max="${b}" step="${st}"></label>`).join("") +
  '<p style="margin:14px 0 0"><button type="button" class="ghost" id="reset">Reset to baseline</button></p>');
function syncCtl() { for (const [k, , , , , f] of CTL) { $("c-" + k).value = S[k]; $("o-" + k).textContent = f(S[k]); } }
let timer;
for (const [k, , , , , f] of CTL) $("c-" + k).addEventListener("input", e => {
  S[k] = +e.target.value; $("o-" + k).textContent = f(S[k]); clearTimeout(timer); timer = setTimeout(recompute, 200);
});
$("ctl").addEventListener("submit", e => e.preventDefault());
$("reset").onclick = () => { S = Object.assign({}, BASE); syncCtl(); recompute(); };

/* Yearly figures: 20 paired years, same seeds for policy and baseline */
const baseRuns = SEEDS.map(s => run(BASE, s));
function recompute() {
  loadYear();
  const runs = SEEDS.map(s => run(S, s)), rate = S.lost_rate_usd_h;
  const total = r => r.maint_cost + r.lost_h * rate;
  const save = runs.map((r, i) => total(baseRuns[i]) - total(r)), m = mean(save);
  const half = 1.96 * Math.sqrt(mean(save.map(x => (x - m) ** 2)) * 20 / 19 / 20);
  const same = CTL.every(([k]) => k === "lost_rate_usd_h" || S[k] === BASE[k]);
  const avg = f => mean(runs.map(f)), b = f => mean(baseRuns.map(f));
  const kpi = (v, l, e) => `<div class="kpi"><b>${v}</b><span>${l}</span><em>${e}</em></div>`;
  const verdict = same ? "Baseline policy" : Math.abs(m) <= half ? "No clear difference from baseline" :
    `${usd(Math.abs(m))} ${m > 0 ? "less" : "more"} than baseline (±${usd(half)})`;
  $("kpis").innerHTML =
    kpi((avg(r => r.output) * 100).toFixed(1) + "%", "Plant output", `Baseline ${(b(r => r.output) * 100).toFixed(1)}%`) +
    kpi(usd(avg(r => r.maint_cost)), "Maintenance cost per year", `Baseline ${usd(b(r => r.maint_cost))}`) +
    kpi(usd(avg(r => r.lost_h) * rate), "Lost production per year", `${n0(avg(r => r.lost_h))} full-output hours`) +
    kpi(usd(avg(total)), "Total cost per year", verdict);
  $("kpinote").textContent = "Averages of 20 simulated years. Crew wages are not included, so weigh any gain from an extra technician against that post's cost.";
  const st = {}; for (const r of runs) for (const k in r.lost_by) st[k] = (st[k] || 0) + r.lost_by[k] / 20;
  const rows = Object.entries(st).sort((x, y) => y[1] - x[1]), top = rows.length ? rows[0][1] : 1;
  $("stages").innerHTML = rows.map(([k, v]) => `<div class="row"><span>${k}</span><div class="bar"><div style="width:${v / top * 100}%"></div></div><span class="num">${n0(v)} h</span></div>`).join("");
  sweep();
}

/* PM interval sweep, in slices so the page stays responsive */
const GRID = [100, 150, 200, 250, 300, 350, 400, 500, 600, 700, 800, 1000, 1200];
function sweep() {
  const id = ++runId, s0 = Object.assign({}, S), out = []; let g = 0;
  $("sweepnote").textContent = "Calculating...";
  (function next() {
    if (id !== runId) return;
    const v = SEEDS.map(s => { const r = run(Object.assign({}, s0, { pm_interval_h: GRID[g] }), s); return r.maint_cost + r.lost_h * s0.lost_rate_usd_h; });
    const m = mean(v), h = 1.96 * Math.sqrt(mean(v.map(x => (x - m) ** 2)) / 19);
    out.push({ x: GRID[g], m, v, lo: m - h, hi: m + h });
    if (++g < GRID.length) setTimeout(next, 0); else drawSweep(out);
  })();
}
let lastSweep;
function drawSweep(d) {
  lastSweep = d;
  const el = $("sweep"), W = el.clientWidth, Ht = el.clientHeight, L = 58, R = 14, T = 16, B = 40; if (!W) return;
  let lo = Math.min(...d.map(p => p.lo)), hi = Math.max(...d.map(p => p.hi));
  const raw = (hi - lo) / 4, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map(k => k * mag).find(k => k >= raw);
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const X = v => L + (v - 50) / 1200 * (W - L - R), Y = v => T + (hi - v) / (hi - lo) * (Ht - T - B);
  const best = d.reduce((a, b) => b.m < a.m ? b : a), path = d.map((p, i) => (i ? "L" : "M") + X(p.x) + " " + Y(p.m)).join("");
  let s = "";
  for (let v = lo; v <= hi + step / 2; v += step) s += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--grid)"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end">${step < 1e4 && hi >= 1e6 ? "$" + (v / 1e6).toFixed(3) + "M" : usd(v)}</text>`;
  for (const v of [200, 400, 600, 800, 1000, 1200]) s += `<text x="${X(v)}" y="${Ht - 20}" text-anchor="middle">${v}</text>`;
  s += `<text x="${(L + W - R) / 2}" y="${Ht - 2}" text-anchor="middle">Hours between PMs</text>`;
  s += `<path d="M${d.map(p => X(p.x) + " " + Y(p.hi)).join("L")}L${d.slice().reverse().map(p => X(p.x) + " " + Y(p.lo)).join("L")}Z" fill="var(--band)"/>`;
  s += `<path d="${path}" fill="none" stroke="var(--mass)" stroke-width="2"/>`;
  if (S.pm_interval_h >= 100) s += `<line x1="${X(S.pm_interval_h)}" x2="${X(S.pm_interval_h)}" y1="${T}" y2="${Ht - B}" stroke="var(--ink2)" stroke-dasharray="4 4"/><text x="${X(S.pm_interval_h) + (S.pm_interval_h > 900 ? -6 : 6)}" y="${T + 10}" text-anchor="${S.pm_interval_h > 900 ? "end" : "start"}">Current setting</text>`;
  s += `<circle cx="${X(best.x)}" cy="${Y(best.m)}" r="5" fill="var(--mass)" stroke="var(--panel)" stroke-width="2"/><g class="cur"></g>`;
  el.innerHTML = `<svg role="img" aria-label="Total yearly cost by PM interval, lowest at ${best.x} hours">${s}</svg><div class="tip"></div>`;
  const tied = d.filter(p => {
    const q = p.v.map((x, i) => x - best.v[i]), a = mean(q); // same seeds, so compare year by year
    return a <= 1.96 * Math.sqrt(mean(q.map(x => (x - a) ** 2)) / 19);
  }).map(p => p.x);
  $("sweepnote").textContent = `Lowest at ${best.x} h (${usd(best.m)}). ` + (tied.length > 1 ? `Intervals from ${tied[0]} to ${tied[tied.length - 1]} h are not clearly worse. ` : "") + "Shaded band is the 95% interval of the average.";
  $("sweeptab").innerHTML = table(["PM interval", "Total cost", "95% interval"], d.map(p => [p.x + " h", "$" + n0(p.m), `$${n0(p.lo)} to $${n0(p.hi)}`]));
  el.onpointermove = e => {
    const x = e.clientX - el.getBoundingClientRect().left, p = d.reduce((a, b) => Math.abs(X(b.x) - x) < Math.abs(X(a.x) - x) ? b : a);
    el.querySelector(".cur").innerHTML = `<circle cx="${X(p.x)}" cy="${Y(p.m)}" r="5" fill="var(--panel)" stroke="var(--mass)" stroke-width="2"/>`;
    tip(el, X(p.x), Y(p.m), `<b>${p.x} h</b><br>${usd(p.m)} per year`);
  };
  el.onpointerleave = () => { el.querySelector(".tip").style.display = "none"; el.querySelector(".cur").innerHTML = ""; };
}
function tip(el, x, y, h) {
  const q = el.querySelector(".tip"); q.innerHTML = h; q.style.display = "block";
  q.style.left = Math.min(Math.max(0, x + 12), el.clientWidth - q.offsetWidth) + "px"; q.style.top = Math.max(0, y - q.offsetHeight - 10) + "px";
}
const table = (h, r) => `<table><thead><tr>${h.map(x => `<th scope="col">${x}</th>`).join("")}</tr></thead><tbody>${r.map(x => `<tr>${x.map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;

/* Plant floor playback of one simulated year */
const stages = [...new Set(P0.assets.map(a => a.stage))];
const tile = (a, i) => `<div class="mc" id="m${i}"><b>${a.id}</b> <span class="s"></span><small></small></div>`;
$("line").innerHTML = stages.filter(s => s !== "Compressed air").map(s => `<div class="stage"><h3>${s}</h3>${P0.assets.map((a, i) => a.stage === s ? tile(a, i) : "").join("")}</div>`).join("");
$("air").innerHTML = P0.assets.map((a, i) => a.stage === "Compressed air" ? tile(a, i) : "").join("");
function loadYear() { year = run(S, seed); drawYear(); paint(); }
function drawYear() {
  const el = $("year"), W = el.clientWidth, Ht = el.clientHeight, L = 8, R = 8, T = 18, B = 16; if (!W) return;
  const wk = [], n = Math.ceil(H / 168); for (let w = 0; w < n; w++) wk.push(0);
  year.rates.forEach((r, i) => {
    let a = r[0]; const e = i + 1 < year.rates.length ? year.rates[i + 1][0] : H;
    while (a < e) { const w = Math.floor(a / 168), z = Math.min(e, (w + 1) * 168, H); wk[w] += r[1] * (z - a); a = z; if (z >= H) break; }
  });
  const v = wk.map((x, w) => x / (Math.min(H, (w + 1) * 168) - w * 168)), bw = (W - L - R) / H * 168;
  let s = `<text x="${L}" y="11">Weekly plant output</text><line x1="${L}" x2="${W - R}" y1="${Ht - B}" y2="${Ht - B}" stroke="var(--line)"/>`;
  v.forEach((x, w) => { const h = x * (Ht - T - B), full = Math.min(H, (w + 1) * 168) - w * 168; s += `<rect x="${L + w * bw}" y="${Ht - B - h}" width="${Math.max(1, bw * full / 168 - 2)}" height="${h}" rx="2" fill="var(--mass)" opacity=".55"/>`; });
  ["Jan", "Apr", "Jul", "Oct"].forEach((k, i) => s += `<text x="${L + [0, 2184, 4368, 6576][i] / H * (W - L - R)}" y="${Ht - 2}">${k}</text>`);
  el.innerHTML = `<svg role="img" aria-label="Weekly plant output over the simulated year">${s}<line id="head" y1="${T}" y2="${Ht - B}" stroke="var(--ink)" stroke-width="2"/></svg><div class="tip"></div>`;
  el.onpointermove = e => { const x = e.clientX - el.getBoundingClientRect().left, w = Math.min(n - 1, Math.max(0, Math.floor((x - L) / bw))); tip(el, x, 40, `Week ${w + 1}<br><b>${Math.round(v[w] * 100)}%</b> output`); };
  el.onpointerleave = () => el.querySelector(".tip").style.display = "none";
}
const doing = { Corrective: "Repair", Preventive: "PM", Inspection: "Inspection" };
let orderKey = "";
function paint() {
  const cur = {}; let waiting = 0, busy = 0; const seen = [];
  for (const j of year.jobs) {
    if (j.created <= t) seen.push(j);
    if (j.created <= t && t < j.end) {
      if (j.kind === "Corrective" || t >= j.start) cur[j.asset] = j;
      if (t < j.start) waiting++; else busy++;
    }
  }
  P0.assets.forEach((a, i) => {
    const j = cur[i], el = $("m" + i);
    let c = "", s = "Running", d = "";
    if (j) {
      const w = t < j.start; c = w ? "wait" : j.kind === "Corrective" ? "fix" : "plan";
      s = w ? "Down, waiting" : doing[j.kind];
      d = (j.cause >= 0 ? P0.causes[j.cause] + ", " : "") + (w ? Math.max(1, Math.round(t - j.created)) + " h so far" : Math.max(1, Math.round(j.end - t)) + " h left");
    }
    el.className = "mc " + c; el.querySelector(".s").textContent = s; el.querySelector("small").textContent = d;
  });
  let r = year.rates[0]; for (const x of year.rates) { if (x[0] > t) break; r = x; }
  $("now").innerHTML = `<span>Time <b>${date(t)}</b></span><span>Output now <b>${Math.round(r[1] * 100)}%</b></span><span>Limited by <b>${r[2] || "nothing"}</b></span><span>Technicians busy <b>${busy} of ${S.technicians}</b></span><span>Orders waiting <b>${waiting}</b></span>`;
  $("scrub").value = t;
  const hd = $("head"); if (hd) { const x = 8 + t / H * ($("year").clientWidth - 16); hd.setAttribute("x1", x); hd.setAttribute("x2", x); }
  const last = seen.slice(-8).reverse(), key = seed + "|" + last.map(j => j.n + (t >= j.end ? "d" : t >= j.start ? "s" : "w")).join();
  if (key !== orderKey) {
    orderKey = key;
    $("orders").innerHTML = last.length ? table(["Opened", "Machine", "Work", "Reported cause", "Status", "High-cost risk", "Final cost"], last.map(j => {
      const q = riskScore(M.risk, P0, j), done = t >= j.end;
      return [date(j.created), P0.assets[j.asset].id + " " + P0.assets[j.asset].type, doing[j.kind], j.reported < 0 ? "Planned" : P0.causes[j.reported],
        done ? "Closed" : t >= j.start ? "In progress" : "Waiting", `${Math.round(q * 100)}%${q > 0.6 ? " (review)" : ""}`, done ? "$" + n0(j.cost) : ""];
    })) : '<p class="note">No work orders yet. Press Play.</p>';
  }
}
$("ordernote").textContent = `Risk is the chance that the job costs more than $${n0(M.risk.threshold_usd)} (the simulated median), scored when the order opens. The score was trained at baseline settings.`;
let prev = 0;
function frame(now) {
  if (!playing) return;
  t += Math.min(0.1, (now - prev) / 1000) * +$("speed").value; prev = now;
  if (t >= H - 1) { t = H - 1; setPlay(false); }
  paint(); requestAnimationFrame(frame);
}
function setPlay(v) { playing = v; $("play").textContent = v ? "Pause" : "Play"; if (v) { if (t >= H - 1) t = 0; prev = performance.now(); requestAnimationFrame(frame); } }
$("play").onclick = () => setPlay(!playing);
$("scrub").addEventListener("input", e => { t = +e.target.value; paint(); });
$("reseed").onclick = () => { seed = seed % 999 + 1; loadYear(); };

/* Checks view */
const names = { events: "All events", corrective: "Corrective jobs", preventive: "Preventive jobs", inspection: "Inspections", hands_on_h: "Repair hours", maint_cost: "Maintenance cost ($)" };
$("valid").innerHTML = table(["Per year", "Log", "Model average", "Model range"], Object.entries(M.validation).map(([k, v]) => [names[k] || k.replace("cause_", "Failures: "), n0(v.log), n0(v.mean), v.p5 === v.p95 ? "Scheduled" : `${n0(v.p5)} to ${n0(v.p95)}`]));
$("audit").innerHTML = table(["Tested on the original log", "Accuracy", "F1", "AUC"], M.audit.models.map(r => [r.model, r.accuracy.toFixed(2), r.f1.toFixed(2), r.auc.toFixed(2)]));
$("auditnote").innerHTML = `<ul><li>Downtime does all the work. It is only known once the repair is over, and cost was generated from it. Without it, AUC falls to 0.53, where a coin flip scores 0.50.</li>
<li>One rule, downtime above about ${M.audit.rule_cut_h} h, matches the random forest.</li>
<li>Each machine ID appears as all ${M.audit.types_per_machine} equipment types, and ${M.audit.failures_during_repair} failures fall inside a repair already under way on the same machine. This model gives each ID one fixed identity.</li>
<li>${n0(M.audit.unlogged_wait_h)} hours of waiting before repair are not in the ${n0(M.audit.logged_downtime_h)} logged downtime hours.</li></ul>`;
$("risk").innerHTML = table(["Method", "AUC", "Accuracy", "Precision", "Recall"], M.risk.scores.map(r => [r.model, r.auc.toFixed(2), r.accuracy.toFixed(2), r.precision.toFixed(2), r.recall.toFixed(2)]));
$("risknote").textContent = `Uses machine type, work type, reported cause, hours since the last PM and queue length. Trained on ${n0(M.risk.train_orders)} simulated orders and tested on ${n0(M.risk.test_orders)} from other years. It learns repair time patterns that the simulator assumes, so these scores show the method works, not how it would do on real orders.`;
$("calib").innerHTML = table(["Orders", "Predicted high cost", "Actually high cost"], M.risk.calibration.map(c => [n0(c.n), Math.round(c.predicted * 100) + "%", Math.round(c.observed * 100) + "%"]));
const pl = M.policy.pm_length, gs = Object.keys(pl[0].cost).sort((a, b) => a - b);
$("pmlen").innerHTML = table(["PM length, share of a repair", ...gs.map(g => g + " h")], pl.map(r => [Math.round(r.pm_ratio * 100) + "%", ...gs.map(g => +g === r.best_interval_h ? `<b>${usd(r.cost[g])}</b>` : usd(r.cost[g]))]));

function route() {
  const c = location.hash === "#check"; $("v-check").hidden = !c; $("v-sim").hidden = c;
  $("t-check").toggleAttribute("aria-current", c); $("t-sim").toggleAttribute("aria-current", !c);
  (c ? $("t-check") : $("t-sim")).setAttribute("aria-current", "page");
  if (c) setPlay(false); else { drawYear(); if (lastSweep) drawSweep(lastSweep); paint(); }
}
addEventListener("hashchange", route);
let rz; addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (!$("v-sim").hidden) { drawYear(); if (lastSweep) drawSweep(lastSweep); paint(); } }, 150); });
syncCtl(); recompute(); t = 24; route();
if (!matchMedia("(prefers-reduced-motion: reduce)").matches && location.hash !== "#check") setPlay(true);
})();
