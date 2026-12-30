import copy

import pytest

from plant.calibrate import log_targets
from plant.engine import load_params, plant_state, simulate

P = load_params()


def test_repeatable():
    assert simulate(P, seed=3)["total_cost"] == simulate(P, seed=3)["total_cost"]


def test_no_overlapping_jobs_on_a_machine():
    by = {}
    for j in simulate(P, seed=2)["jobs"]:
        by.setdefault(j["asset"], []).append(j)
    for jobs in by.values():
        jobs.sort(key=lambda j: j["start"])
        assert all(b["start"] >= a["end"] - 1e-9 for a, b in zip(jobs, jobs[1:]))


@pytest.mark.parametrize("crew", [1, 2])
def test_crew_limit(crew):
    jobs = simulate(P, {"technicians": crew}, 4)["jobs"]
    marks = sorted([(j["start"], 1) for j in jobs] + [(j["end"], -1) for j in jobs])
    busy = peak = 0
    for _, d in marks:
        busy += d
        peak = max(peak, busy)
    assert peak <= crew


def test_line_logic():
    a, n = P["assets"], len(P["assets"])
    assert plant_state(a, [True] * n) == (1, None)
    assert plant_state(a, [i != 6 for i in range(n)]) == (0, "Assembly conveyor")
    assert plant_state(a, [i != 4 for i in range(n)])[0] == pytest.approx(0.55)


def test_lost_hours_add_up():
    r = simulate(P, seed=6)
    assert sum(r["lost_by"].values()) == pytest.approx(r["lost_h"])


def test_pm_cannot_help_random_failures():
    """With constant hazard and instant PM, the PM interval should not change failures."""
    q = copy.deepcopy(P)
    q["beta"] = [1.0] * 5
    q["repair"]["pm_ratio"] = 1e-6
    mean = lambda pm: sum(simulate(q, {"pm_interval_h": pm, "inspection_interval_h": 0}, s)["count"]["Corrective"]
                          for s in range(40)) / 40
    assert mean(100) == pytest.approx(mean(0), rel=0.03)


def test_baseline_matches_log():
    target = log_targets(P)
    runs = [simulate(P, seed=s) for s in range(500, 540)]
    avg = lambda f: sum(map(f, runs)) / len(runs)
    assert avg(lambda r: r["events"]) == pytest.approx(target["events"], rel=0.03)
    assert avg(lambda r: r["hands_on_h"]) == pytest.approx(target["hands_on_h"], rel=0.03)
    assert avg(lambda r: r["maint_cost"]) == pytest.approx(target["maint_cost"], rel=0.03)
