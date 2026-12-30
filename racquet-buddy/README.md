# Racquet Buddy digital model

A physics and sensor model of a smart racquet coach for tennis and badminton. It simulates a hit, produces the readings a sensor on the racquet would give, and works back from those readings to where the ball landed and what to coach.

**[Open the live model](https://praful0007.github.io/racquet-buddy/)** · **[Open the phone app](https://praful0007.github.io/racquet-buddy/app.html)**

Racquet Buddy began as a team product concept in a Rice University course. This model is my extension of it: I wanted to know whether the hardware in the pitch could deliver what it promised.

## Findings

Share of simulated hits placed within 3 cm, against the concept's 90% target. The device weighs 20 g; each cell is 150 hits. Always guessing the centre would score 15% in tennis and 31% in badminton.

| Sensor and mount | Tennis | Badminton |
|---|---|---|
| 2,000°/s, 16 g, 100 samples/s, butt cap | 18 to 44% | 38 to 60% |
| 4,000°/s, 80 g, 960 samples/s, butt cap | 78 to 89% | 58 to 92% |
| 4,000°/s, 200 g, 960 samples/s, butt cap | 99% | 86 to 97% |
| 4,000°/s, 200 g, 960 samples/s, throat | 51 to 67% | 42 to 73% |

Ranges run from the worst stroke to the best.

- **Mount at the butt cap.** The throat takes far more shock, and weight there changes the swing more.
- **Badminton needs a lighter device.** 20 g adds 23% to the racquet's weight.
- **A 30 ms sync target is loose.** At 54 mph the racquet head moves about 72 cm in that time.
- **Quick cues must be worked out on the phone.** My estimate is about 210 ms, against about 2 seconds when waiting for cloud video.

## How it works

1. **Impact:** a rigid racquet and ball, tuned to published bounce values. The ball leaves before the handle can react, so grip does not change ball speed.
2. **Virtual sensor:** rotation, shock and grip force, with noise, limited range, sampling and hand mass.
3. **Estimate:** the jumps in motion at contact give the impact point. A ridge regression trained on 200 known hits then corrects for the racquet and sensor.
4. **Coaching:** simple rules find a loosening grip, early squeezing, off-centre contact or fading speed.

## Phone app

`app.html` is a working prototype of the player's app: live play, a session report, a coach with drills, and progress over time. It uses the same engine and sees only the sensor estimates. The shots, the player and the sample history are simulated, and no sensor is connected. Your own sessions are saved in your browser. On a phone, use the browser's Add to Home Screen option to open it like an app.

## Limits

These are simulated results, and real accuracy will be lower. The swings are clean, with no spin and no sensor slipping. Grip forces, hand stiffness, vibration, noise, delays and coaching thresholds are assumptions that need testing on a prototype.

Sources: [Cross and Lindsey](https://twu.tennis-warehouse.com/learning_center/freehandheld.php) for bounce, [Towler and colleagues](https://www.nature.com/articles/s41598-023-37108-x) for badminton racquets, [ST](https://www.st.com/en/mems-and-sensors/lsm6dsv80x.html) for sensor limits.

## Run it

Open `index.html` in a browser. There is nothing to install.

```bash
node test.js            # physics and estimator checks
node test.js --table    # also reprint the accuracy tables
```

Prafull Suresh Lokhande
