/* Run: node test.js            checks
        node test.js --table    also prints the accuracy tables used in the README */
const assert = require("node:assert"), R = require("./engine.js");
const near = (a, b, tol, what) => assert(Math.abs(a - b) <= tol, `${what}: ${a.toFixed(3)} is not within ${tol} of ${b}`);
const T = R.SPORTS.tennis, hw = { gyro: 4000, acc: 200, fs: 960, mass: .02, at: "butt", cal: 1 };

// Bounce values against Cross and Lindsey's general ranges
const B = R.body(T, []);
near(R.acor(T, B, T.head.x, 0), .4, .03, "bounce at centre");
near(R.acor(T, B, T.head.x - .12, 0), .5, .04, "bounce at throat");
near(R.acor(T, B, T.head.x + .14, 0), .15, .06, "bounce near tip");

// Adding no mass changes nothing; the parallel axis sum is consistent
near(B.Isw, T.Isw, 1e-9, "swingweight");
near(R.body(T, [[.02, .36]]).Isw - T.Isw, .02 * .26 ** 2, 1e-9, "added swingweight at throat");

// Momentum: impulse equals the ball's change in momentum
const sw = R.swing(T, 24, .33, 18), im = R.impact(T, B, sw, .53, 0);
near(im.J, T.m * (18 + im.out), 1e-9, "impulse");

// Same seed, same answer
const one = () => R.shot(T, "forehand", 24, 18, { x: .55, y: .02 }, R.calm, hw, R.rng(3));
assert.deepStrictEqual(one().est, one().est);

// The estimator is close when nothing saturates, and worse when the sensor does
const good = R.bench("tennis", "forehand", 24, hw, 100, 21), poor = R.bench("tennis", "forehand", 24, { ...hw, gyro: 2000, acc: 16 }, 100, 21);
assert(good.near > .9 && poor.near < .6, "sensor range should decide accuracy");
assert(R.bench("tennis", "serve", 36, { ...hw, gyro: 2000 }, 50, 21).speedErr > .1, "a serve should exceed 2,000 deg/s");

// Loosening is detected, a steady grip is not flagged
const drop = l => R.shot(T, "forehand", 24, 18, { x: .53, y: 0 }, { base: 20, peak: 60, lead: 0, loosen: l }, hw, R.rng(5)).est.drop;
assert(drop(.45) > .2 && drop(0) < .1, "grip loosening");
console.log("All checks passed");

if (process.argv.includes("--table")) for (const k in R.SPORTS) for (const at of ["butt", "throat"]) for (const [g, a, f] of [[2000, 16, 100], [2000, 16, 480], [4000, 80, 960], [4000, 200, 960], [4000, 400, 960]])
  console.log(k, at, `${g}/${a}g/${f}`, Object.entries(R.SPORTS[k].strokes).map(([s, v]) => `${v[0]} ${Math.round(100 * R.bench(k, s, v[1], { ...hw, gyro: g, acc: a, fs: f, at }, 150, 21).near)}%`).join(", "));
