"""High-cost risk score using only what a planner knows when the work order opens."""
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, f1_score, precision_score, recall_score, roc_auc_score

from .engine import simulate


def work_orders(p, seeds):
    rows = []
    for s in seeds:
        for j in simulate(p, seed=s)["jobs"]:
            rows.append({"type": p["assets"][j["asset"]]["type"], "kind": j["kind"],
                         "cause": "None" if j["reported"] < 0 else p["causes"][j["reported"]],
                         "since_pm_100h": j["since_pm"] / 100, "queue": j["queue"], "cost": j["cost"]})
    return pd.DataFrame(rows)


def train(p, train_seeds=range(2001, 2041), test_seeds=range(3001, 3021)):
    tr, te = work_orders(p, train_seeds), work_orders(p, test_seeds)
    cut = float(tr.cost.median())
    X = pd.get_dummies(tr.drop(columns="cost"), dtype=float)
    Z = pd.get_dummies(te.drop(columns="cost"), dtype=float).reindex(columns=X.columns, fill_value=0)
    y, yt = tr.cost > cut, te.cost > cut

    def score(name, prob, pred=None):
        pred = prob > 0.5 if pred is None else pred
        return {"model": name, "auc": round(float(roc_auc_score(yt, prob)), 3),
                "accuracy": round(float(accuracy_score(yt, pred)), 3), "f1": round(float(f1_score(yt, pred)), 3),
                "precision": round(float(precision_score(yt, pred)), 3), "recall": round(float(recall_score(yt, pred)), 3)}

    lr = LogisticRegression(max_iter=5000).fit(X, y)
    gb = HistGradientBoostingClassifier(random_state=0).fit(X, y)
    prob = lr.predict_proba(Z)[:, 1]
    rule = (te.kind == "Corrective").astype(float)
    # Calibration by score band: predicted against observed share of high-cost orders
    band = np.clip((prob * 5).astype(int), 0, 4)
    calib = [{"predicted": round(float(prob[band == b].mean()), 3), "observed": round(float(yt[band == b].mean()), 3),
              "n": int((band == b).sum())} for b in range(5) if (band == b).any()]
    return {
        "threshold_usd": round(cut, 2), "intercept": float(lr.intercept_[0]),
        "coef": {k: float(v) for k, v in zip(X.columns, lr.coef_[0])},
        "train_orders": len(tr), "test_orders": len(te),
        "scores": [score("Rule: every corrective job is high cost", rule, rule > 0),
                   score("Logistic regression (used here)", prob),
                   score("Gradient boosting", gb.predict_proba(Z)[:, 1])],
        "calibration": calib,
    }
