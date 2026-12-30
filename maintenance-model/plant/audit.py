"""Checks on the original course dataset and classifier."""
import numpy as np
import pandas as pd
from scipy import stats
from sklearn.compose import make_column_transformer
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, f1_score, roc_auc_score
from sklearn.model_selection import RepeatedStratifiedKFold, cross_validate
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import OneHotEncoder

from .calibrate import LOG

CAT = ["equipment_type", "maintenance_type", "failure_cause", "department", "priority", "failure_month"]


def run():
    d = pd.read_csv(LOG, parse_dates=["failure_datetime", "repair_start_datetime", "repair_end_datetime"])
    y = (d.maintenance_cost > d.maintenance_cost.median()).astype(int)
    cv = RepeatedStratifiedKFold(n_splits=5, n_repeats=10, random_state=42)
    models = {"Logistic regression": LogisticRegression(max_iter=2000),
              "Random forest": RandomForestClassifier(200, random_state=42, n_jobs=-1)}
    rows = []
    for name, model in models.items():
        for label, cols in (("with downtime", CAT + ["downtime_hours"]), ("without downtime", CAT)):
            pipe = make_pipeline(make_column_transformer(
                (OneHotEncoder(handle_unknown="ignore"), CAT), remainder="passthrough"), model)
            r = cross_validate(pipe, d[cols], y, cv=cv, scoring=["accuracy", "f1", "roc_auc"])
            rows.append({"model": f"{name}, {label}", **{k: round(float(r["test_" + s].mean()), 3)
                         for k, s in (("accuracy", "accuracy"), ("f1", "f1"), ("auc", "roc_auc"))}})
    # One cut on downtime, chosen on the training folds only
    x, yy, acc, f1, au, cuts = d.downtime_hours.values, y.values, [], [], [], []
    for tr, te in cv.split(d, y):
        grid = np.unique(x[tr])
        cut = max(grid, key=lambda g: ((x[tr] > g) == yy[tr]).mean())
        cuts.append(cut)
        acc.append(accuracy_score(yy[te], x[te] > cut))
        f1.append(f1_score(yy[te], x[te] > cut))
        au.append(roc_auc_score(yy[te], x[te]))
    rows.append({"model": "One rule: downtime above a cut-off", "accuracy": round(float(np.mean(acc)), 3),
                 "f1": round(float(np.mean(f1)), 3), "auc": round(float(np.mean(au)), 3)})
    overlap = 0
    for _, g in d.sort_values("failure_datetime").groupby("equipment_id"):
        ends = np.maximum.accumulate(g.repair_end_datetime.values)[:-1]
        overlap += int((g.failure_datetime.values[1:] < ends).sum())
    return {
        "models": rows,
        "rule_cut_h": round(float(np.median(cuts)), 2),
        "types_per_machine": int(d.groupby("equipment_id").equipment_type.nunique().max()),
        "failures_during_repair": overlap,
        "unlogged_wait_h": round(float((d.repair_start_datetime - d.failure_datetime).dt.total_seconds().sum() / 3600), 0),
        "logged_downtime_h": round(float(d.downtime_hours.sum()), 0),
        "p_equal_failures_per_machine": round(float(stats.chisquare(d.equipment_id.value_counts()).pvalue), 2),
        "p_cost_by_cause": round(float(stats.kruskal(*[g.maintenance_cost for _, g in d.groupby("failure_cause")]).pvalue), 3),
        "mean_cost_by_cause": d.groupby("failure_cause").maintenance_cost.mean().round(0).to_dict(),
    }
