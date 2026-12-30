"""Discrete-event model of a 10-machine plant and its maintenance crew.

engine.js is a line-by-line port of this file. tests/test_parity.py checks that
both give the same events for the same seed, so change them together.
"""
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CORRECTIVE, PREVENTIVE, INSPECTION = "Corrective", "Preventive", "Inspection"
INF = float("inf")


def load_params():
    return json.loads((ROOT / "params.json").read_text())


def mulberry32(seed):
    """Small 32-bit generator that behaves identically in Python and JavaScript."""
    a = seed & 0xFFFFFFFF

    def imul(x, y):
        return (x * y) & 0xFFFFFFFF

    def rnd():
        nonlocal a
        a = (a + 0x6D2B79F5) & 0xFFFFFFFF
        t = a
        t = imul(t ^ (t >> 15), t | 1)
        t ^= (t + imul(t ^ (t >> 7), t | 61)) & 0xFFFFFFFF
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296

    return rnd


def weibull_life(u, beta, eta, age):
    """Age at failure, given survival to `age`."""
    return eta * ((age / eta) ** beta - math.log(1 - u)) ** (1 / beta)


def plant_state(assets, up):
    """(fraction of full output, limiting stage). Parallel machines add, stages are in series."""
    stage = {}
    for i, a in enumerate(assets):
        stage[a["stage"]] = stage.get(a["stage"], 0) + (a["cap"] if up[i] else 0)
    rate, limit = 1, None
    for name, cap in stage.items():
        if cap < rate - 1e-12:
            rate, limit = cap, name
    return rate, limit


def simulate(p, policy=None, seed=1):
    pol = {**p["policy"], **(policy or {})}
    assets, n, m = p["assets"], len(p["assets"]), len(p["causes"])
    beta, R, horizon = p["beta"], p["repair"], p["horizon_h"]
    rng = [mulberry32(seed * 1009 + i * 7919) for i in range(n)]
    eta = [[p["eta_base_h"][c] / p["cause_weight"][a["type"]][c] ** (1 / beta[c])
            for c in range(m)] for a in assets]
    age = [[0.0] * m for _ in range(n)]
    life = [[weibull_life(rng[i](), beta[c], eta[i][c], 0.0) for c in range(m)]
            for i in range(n)]
    up = [True] * n
    crit = [1 - plant_state(assets, [k != i for k in range(n)])[0] for i in range(n)]
    pm_int = pol["pm_interval_h"] or INF
    in_int = pol["inspection_interval_h"] or INF
    due = {
        PREVENTIVE: [pm_int * (i + 1) / n if pm_int < INF else INF for i in range(n)],
        INSPECTION: [in_int * (i + 0.5) / n if in_int < INF else INF for i in range(n)],
    }
    step = {PREVENTIVE: pm_int, INSPECTION: in_int}
    pending = {PREVENTIVE: [False] * n, INSPECTION: [False] * n}
    last_pm = [0.0] * n
    queue, active, jobs = [], [], []
    rates = [(0.0, 1, None)]
    t, lost, down, lost_by = 0.0, 0.0, [0.0] * n, {}

    sigma = math.sqrt(math.log(1 + R["cv"] ** 2))

    def hours(i, mean):
        z = math.sqrt(-2 * math.log(1 - rng[i]())) * math.cos(2 * math.pi * rng[i]())
        return mean * math.exp(sigma * z - sigma * sigma / 2)

    def new_job(i, kind, cause):
        reported = -1
        if kind == CORRECTIVE:
            r1, r2 = rng[i](), rng[i]()
            reported = cause if r1 < p["diagnosis_accuracy"] else int(r2 * m)
        job = {"n": len(jobs), "asset": i, "kind": kind, "cause": cause,
               "reported": reported, "created": t, "start": None, "end": None,
               "hours": 0.0, "cost": 0.0, "since_pm": t - last_pm[i],
               "queue": len(queue), "found": []}
        jobs.append(job)
        queue.append(job)

    def start(job):
        i, kind = job["asset"], job["kind"]
        base = R["corrective_mean_h"] * R["type_factor"][assets[i]["type"]]
        delay = 0.0
        if kind == CORRECTIVE:
            delay = p["dispatch_max_h"] * rng[i]()
            h = hours(i, base * R["cause_factor"][job["cause"]])
        elif kind == PREVENTIVE:
            h = hours(i, base * R["pm_ratio"])
        else:
            h = hours(i, base * R["inspection_ratio"])
            for c in range(m):
                hit = rng[i]() < p["detect_prob"]
                if hit and beta[c] > 1 and life[i][c] - age[i][c] < p["pf_window_h"]:
                    job["found"].append(c)
                    h += hours(i, base * R["cause_factor"][c] * R["planned_fix_ratio"])
        k = p["cost"]
        job["hours"] = h
        job["cost"] = k["callout"] + h * (k["rate_min"] + (k["rate_max"] - k["rate_min"]) * rng[i]())
        job["start"] = t + delay
        job["end"] = t + delay + h
        up[i] = False
        active.append(job)

    def finish(job):
        i, kind = job["asset"], job["kind"]
        renew = [job["cause"]] if kind == CORRECTIVE else job["found"]
        for c in renew:
            age[i][c] = 0.0
            life[i][c] = weibull_life(rng[i](), beta[c], eta[i][c], 0.0)
        if kind == PREVENTIVE:
            for c in range(m):
                age[i][c] *= 1 - pol["pm_effectiveness"]
                life[i][c] = weibull_life(rng[i](), beta[c], eta[i][c], age[i][c])
            last_pm[i] = t
        if kind != CORRECTIVE:
            pending[kind][i] = False
            while due[kind][i] <= t:
                due[kind][i] += step[kind]
        up[i] = True

    def next_job():
        best, key = None, None
        for j in queue:
            i = j["asset"]
            if j["kind"] != CORRECTIVE and not up[i]:
                continue  # planned work waits until the machine is back
            k = (0 if j["kind"] == CORRECTIVE else 1,
                 -crit[i] if pol["dispatch"] == "criticality" else 0, j["n"])
            if key is None or k < key:
                best, key = j, k
        return best

    while True:
        # Earliest next event. Ties resolve in this order, then by machine number.
        tn, ev = horizon, None
        for j in active:
            if j["end"] < tn:
                tn, ev = j["end"], ("end", j)
        for i in range(n):
            if up[i]:
                for c in range(m):
                    f = t + max(0.0, life[i][c] - age[i][c])
                    if f < tn:
                        tn, ev = f, ("fail", i, c)
            for kind in (PREVENTIVE, INSPECTION):
                if not pending[kind][i] and due[kind][i] < tn:
                    tn, ev = max(t, due[kind][i]), ("due", i, kind)
        dt = tn - t
        cut = (1 - rates[-1][1]) * dt
        lost += cut
        if rates[-1][2]:
            lost_by[rates[-1][2]] = lost_by.get(rates[-1][2], 0) + cut
        for i in range(n):
            if up[i]:
                for c in range(m):
                    age[i][c] += dt
            else:
                down[i] += dt
        t = tn
        if ev is None:
            break
        if ev[0] == "end":
            active.remove(ev[1])
            finish(ev[1])
        elif ev[0] == "fail":
            up[ev[1]] = False
            new_job(ev[1], CORRECTIVE, ev[2])
        else:
            pending[ev[2]][ev[1]] = True
            new_job(ev[1], ev[2], -1)
        while len(active) < pol["technicians"]:
            j = next_job()
            if j is None:
                break
            queue.remove(j)
            start(j)
        rate, limit = plant_state(assets, up)
        if (rate, limit) != rates[-1][1:]:
            rates.append((t, rate, limit))

    done = [j for j in jobs if j["start"] is not None]
    count = {k: sum(j["kind"] == k for j in done) for k in (CORRECTIVE, PREVENTIVE, INSPECTION)}
    maint = sum(j["cost"] for j in done)
    corr = [j for j in done if j["kind"] == CORRECTIVE]
    return {
        "jobs": done, "rates": rates, "down": down, "lost_by": lost_by, "count": count,
        "events": len(done), "hands_on_h": sum(j["hours"] for j in done),
        "wait_h": sum(j["start"] - j["created"] for j in corr),
        "maint_cost": maint, "lost_h": lost, "output": 1 - lost / horizon,
        "lost_cost": lost * pol["lost_rate_usd_h"],
        "total_cost": maint + lost * pol["lost_rate_usd_h"],
        "by_cause": [sum(j["cause"] == c for j in corr) for c in range(m)],
    }
