# TPV pellet quality simulator

A digital model of a thermoplastic vulcanizate (TPV) extrusion line. The filter screen slips out of line, hourly rounds catch it or miss it, and the lab passes or fails each batch. It tests which fixes would bring the batch failure rate under 10%.

**[Open the simulator](https://praful0007.github.io/tpv-quality/)** · **[Open the operator checklist](https://praful0007.github.io/tpv-quality/checklist.html)**

It extends a Lean Six Sigma team project from my master's at Rice University. All results after the fixes are projected by this model, not measured.

## Findings

| Plan | Batches failing | Saved per year |
|---|---|---|
| As found | 15.7% | |
| One-page checklist | 13.7% | $104k |
| Checklist and color markers | 10.0% | $294k |
| Project plan: checklist, markers and QR scans | 9.9% | $302k |
| Project plan, lab controls and a pressure sensor | 7.9% | $402k |

Savings are before costs, at 40 batches a week and $2,500 per failed batch.

- **Doing the checks is not enough.** Shifts with high compliance still failed 12 to 15% of batches. The operator also has to spot the slipped screen, which is what the color markers are for.
- **Small gains cannot be proved quickly.** The project's $40,300 saving assumed a 5% relative cut, from 15.6% to 14.8%. At 40 batches a week, confirming that would take many years of data. Reaching 9.9% takes about 13 weeks before and 13 after.
- **The lab sample has a blind spot.** Pellets are sampled in hour 2 of 8. In the model, about 1 batch in 5 passes and then has the screen slip later in the shift.

## How it works

1. Each hour the screen may slip. A round fixes it if the round is done and the operator notices.
2. The lab fails a batch if the screen is out of line in hour 2, or if another cause pushes defects above 10 per strip.
3. For each shift, the slip rate and the other-cause rate are solved so the model matches the project's failure rates at both high and low compliance.
4. Fixes change how often rounds are done, how often a slip is noticed, or how often other causes fail a batch.

## Operator checklist

`checklist.html` is a working prototype of the one-page SOP for a phone: five checkpoints, green and red pictures, response steps when something is wrong, and a shift handover. Scans are simulated and records stay in the browser.

## Limits

The project did not record what "low compliance" meant. Assuming 40 to 64% of checks done, the project plan lands between 9.2% and 12.1%, so a pilot should come first. How often slips are noticed, the effect of the lab controls and sensor, and every cost except the checklist rollout are assumptions. They are at the top of `engine.js`.

## Run it

Open `index.html` in a browser. There is nothing to install.

```bash
node test.js            # fit, formula and simulation checks
node test.js --table    # also print results for each plan
```

Prafull Suresh Lokhande
