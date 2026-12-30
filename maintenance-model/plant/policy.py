"""Policy study: common random seeds, so differences come from the policy and not luck."""
import copy

import numpy as np

from .engine import simulate

KEYS = ("events", "maint_cost", "lost_h", "output", "wait_h", "total_cost")


def runs(p, policy, seeds):
    return [simulate(p, policy, s) for s in seeds]


def paired(base, alt, key="total_cost"):
    """Mean saving against the base case and its 95% interval."""
    d = np.array([b[key] - a[key] for a, b in zip(alt, base)])
    half = 1.96 * d.std(ddof=1) / np.sqrt(len(d))
    return {"mean": round(float(d.mean()), 1), "lo": round(float(d.mean() - half), 1), "hi": round(float(d.mean() + half), 1)}


def study(p, seeds=range(1, 101)):
    base = runs(p, None, seeds)
    out = {"seeds": len(seeds), "baseline": {k: round(float(np.mean([r[k] for r in base])), 3) for k in KEYS}, "cases": []}
    stages = {}
    for r in base:
        for k, v in r["lost_by"].items():
            stages[k] = stages.get(k, 0) + v / len(base)
    out["baseline"]["lost_by"] = {k: round(v, 1) for k, v in stages.items()}
    cases = {
        "No preventive maintenance": {"pm_interval_h": 0},
        "PM every 200 h": {"pm_interval_h": 200},
        "PM every 300 h": {"pm_interval_h": 300},
        "PM every 500 h": {"pm_interval_h": 500},
        "PM every 600 h": {"pm_interval_h": 600},
        "No inspections": {"inspection_interval_h": 0},
        "Inspections every 275 h": {"inspection_interval_h": 275},
        "1 technician on duty": {"technicians": 1},
        "3 technicians on duty": {"technicians": 3},
        "First-come dispatch": {"dispatch": "fifo"},
        "1 technician, first-come dispatch": {"technicians": 1, "dispatch": "fifo"},
    }
    for name, pol in cases.items():
        alt = runs(p, pol, seeds)
        out["cases"].append({"case": name, "policy": pol,
                             **{k: round(float(np.mean([r[k] for r in alt])), 3) for k in KEYS},
                             "saving": paired(base, alt), "lost_h_saved": paired(base, alt, "lost_h")})
    # The best interval depends on how long a PM takes, which the log cannot tell us
    out["pm_length"] = []
    grid = (150, 200, 250, 300, 350, 400, 500, 600, 800, 1000)
    for ratio in (0.3, 0.45, 0.6, 0.75):
        q = copy.deepcopy(p)
        q["repair"]["pm_ratio"] = ratio
        cost = [float(np.mean([r["total_cost"] for r in runs(q, {"pm_interval_h": g}, list(seeds)[:60])])) for g in grid]
        out["pm_length"].append({"pm_ratio": ratio, "best_interval_h": grid[int(np.argmin(cost))],
                                 "cost": {str(g): round(c) for g, c in zip(grid, cost)}})
    return out
