"""Fit failure rates and repair time so the baseline year reproduces the log totals."""
import json

import numpy as np
import pandas as pd

from .engine import ROOT, load_params, simulate

LOG = ROOT / "data" / "equipment_maintenance_log.csv"


def log_targets(p):
    d = pd.read_csv(LOG)
    corr = d[d.maintenance_type == "Corrective"]
    wait = (pd.to_datetime(d.repair_start_datetime) - pd.to_datetime(d.failure_datetime))
    return {
        "events": len(d),
        "corrective": len(corr),
        "preventive": int((d.maintenance_type == "Preventive").sum()),
        "inspection": int((d.maintenance_type == "Inspection").sum()),
        "hands_on_h": round(float(d.downtime_hours.sum()), 1),
        "maint_cost": round(float(d.maintenance_cost.sum()), 0),
        "wait_h_per_event": round(float(wait.dt.total_seconds().mean() / 3600), 3),
        "by_cause": [int((corr.failure_cause == c).sum()) for c in p["causes"]],
    }


def fit(iterations=14, seeds=range(1000, 1060)):
    p = load_params()
    target = log_targets(p)
    for _ in range(iterations):
        runs = [simulate(p, seed=s) for s in seeds]
        got = np.mean([r["by_cause"] for r in runs], axis=0)
        # Damped update: failures scale roughly with 1/eta (random) or steeper (wear-out)
        for c, g in enumerate(got):
            p["eta_base_h"][c] *= (g / target["by_cause"][c]) ** (0.8 / p["beta"][c])
        p["repair"]["corrective_mean_h"] *= target["hands_on_h"] / np.mean([r["hands_on_h"] for r in runs])
    p["eta_base_h"] = [round(x, 1) for x in p["eta_base_h"]]
    p["repair"]["corrective_mean_h"] = round(p["repair"]["corrective_mean_h"], 3)
    return p


def validate(p, seeds=range(1, 201)):
    """Baseline Monte Carlo on seeds the fit never used, against the log."""
    target = log_targets(p)
    runs = [simulate(p, seed=s) for s in seeds]
    get = {
        "events": lambda r: r["events"],
        "corrective": lambda r: r["count"]["Corrective"],
        "preventive": lambda r: r["count"]["Preventive"],
        "inspection": lambda r: r["count"]["Inspection"],
        "hands_on_h": lambda r: r["hands_on_h"],
        "maint_cost": lambda r: r["maint_cost"],
    }
    out = {}
    for k, f in get.items():
        v = np.array([f(r) for r in runs])
        out[k] = {"log": target[k], "mean": round(float(v.mean()), 1),
                  "p5": round(float(np.percentile(v, 5)), 1), "p95": round(float(np.percentile(v, 95)), 1)}
    cause = np.array([r["by_cause"] for r in runs])
    for c, name in enumerate(p["causes"]):
        v = cause[:, c]
        out["cause_" + name] = {"log": target["by_cause"][c], "mean": round(float(v.mean()), 1),
                                "p5": round(float(np.percentile(v, 5)), 1), "p95": round(float(np.percentile(v, 95)), 1)}
    return out


def save(p):
    text = json.dumps(p, indent=2)
    (ROOT / "params.json").write_text(text + "\n")
