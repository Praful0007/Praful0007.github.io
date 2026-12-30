"""The browser engine and the Python engine must tell the same story."""
import json
import shutil
import subprocess

import pytest

from plant.engine import ROOT, load_params, simulate

CASES = [({}, 1), ({}, 77), ({"pm_interval_h": 0, "inspection_interval_h": 0}, 5),
         ({"pm_interval_h": 150, "technicians": 1, "dispatch": "fifo"}, 9), ({"technicians": 3}, 12)]


@pytest.mark.skipif(not shutil.which("node"), reason="Node.js not installed")
@pytest.mark.parametrize("policy,seed", CASES)
def test_same_events(policy, seed):
    code = ("const e=require('./engine.js'),p=require('./params.json');"
            f"const r=e.simulate(p,{json.dumps(policy)},{seed});console.log(JSON.stringify(r))")
    js = json.loads(subprocess.run(["node", "-e", code], cwd=ROOT, capture_output=True, text=True, check=True).stdout)
    py = simulate(load_params(), policy, seed)
    assert len(js["jobs"]) == len(py["jobs"])
    for a, b in zip(js["jobs"], py["jobs"]):
        assert (a["asset"], a["kind"], a["cause"], a["reported"]) == (b["asset"], b["kind"], b["cause"], b["reported"])
        for k in ("created", "start", "end", "cost"):
            assert a[k] == pytest.approx(b[k], rel=1e-9)
    for k in ("maint_cost", "lost_h", "total_cost"):
        assert js[k] == pytest.approx(py[k], rel=1e-9)
