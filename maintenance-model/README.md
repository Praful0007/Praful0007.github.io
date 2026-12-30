# Plant maintenance digital model

A simulator of one year in a 10-machine plant. Machines wear and fail, wait for a technician, and hold up the line. It shows what a maintenance policy does to output and cost, and scores each work order for high-cost risk when it opens.

**[Open the live model](https://praful0007.github.io/maintenance-model/)**

It extends my RCEL 506 course project at Rice University, *Equipment Maintenance Analytics and Cost Prediction in a Manufacturing Plant*. The maintenance log is synthetic course data, not records from a real plant.

## What changed from the course project

| Course project | This model |
|---|---|
| Classifies past work orders | Simulates the plant, so policies can be compared |
| Each machine ID appears as all 5 equipment types | Each ID is one machine with a place in the line |
| Uses actual downtime to predict high cost | Uses only what is known when the order opens |
| Counts maintenance cost | Adds waiting time and lost production |

The original classifier reached about 0.91 accuracy because cost was generated from downtime. A single rule, downtime above about 2.8 h, does equally well (0.91). Without downtime, the random forest falls to an AUC of 0.53, where a coin flip scores 0.50. The risk score here reaches an AUC of 0.74 on unseen simulated years. It learns repair time patterns that the simulator assumes, so treat that as a test of the method and not as expected accuracy on real orders.

## Results at baseline settings

Averages of 100 simulated years at $500 per lost full-output hour. Savings compare the same random seeds, with 95% intervals.

| Change | Effect on yearly cost |
|---|---|
| No preventive maintenance | $16k more (4k to 27k) |
| PM every 200 h instead of 400 h | $64k more (53k to 76k) |
| PM every 500 h | No clear difference |
| 1 technician on duty instead of 2 | $137k more (129k to 145k), before wages |
| No inspections | $68k less (56k to 80k) |

- **PM length matters more than PM timing.** Cutting a PM from 60% to 30% of a repair's length lowers yearly cost by about 8% at the same 400 h interval, and moves the best interval to around 200 h.
- **The second technician is worth about $16 per hour on duty.** At $500 per lost hour, a round-the-clock second post only pays if it costs less than that.
- **Inspections lose money here** because the model stops the machine for each one. Checks done while running would change this result.

## How it works

- **Failures:** five causes per machine, each with a Weibull life. Bearing, hydraulic and electrical faults wear out; overload and sensor faults are random, so PM cannot prevent them.
- **PM:** removes 70% of accumulated wear (Kijima type II virtual age).
- **Inspection:** finds 60% of wear-out faults due within the next 120 running hours and fixes them in half the time.
- **Crew:** failures come before planned work, and machines that cost the line most output come first.
- **Line:** parallel machines add capacity, stages run in series, and compressed air feeds every stage.
- **Calibration:** failure rates and repair time are fitted until the average year matches the log: 801 events against 800, and $395.5k against $395.5k. These totals were used in the fit, so the match confirms calibration, not predictive accuracy.

The line layout, wear-out shapes, repair time differences, PM and inspection settings, and the value of a lost hour are assumptions. They are all in `params.json`. Buffers, spare parts lead time, shifts and wages are left out.

## Run it

```bash
pip install -r requirements.txt
python run_all.py          # rebuild results/ and model.js (about 3 minutes)
python run_all.py --fit    # refit params.json to the log first
python -m pytest           # Node.js is needed for the browser comparison tests
```

| Path | Contents |
|---|---|
| `plant/engine.py` | Discrete-event simulation |
| `plant/calibrate.py` | Fit to the log and baseline check |
| `plant/audit.py` | Tests of the original dataset and classifier |
| `plant/risk.py` | Work-order risk score |
| `plant/policy.py` | Policy comparisons |
| `engine.js`, `app.js`, `index.html` | Web page, using a port of the same engine |
| `tests/` | Logic tests, and an event-by-event match between the Python and JavaScript engines |

Prafull Suresh Lokhande, Rice University
