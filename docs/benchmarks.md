# Benchmarks

## Metrics collector overhead (`metrics-collector`, task 6.2)

Budget (spec "Collector overhead budget"): average **< 1% of one CPU core** and **< 60 MB**
of memory over any 10-minute window on the reference machine.

Reference machine: the developer's Mac (Apple silicon, macOS). Record its model and OS
version in each run.

### How to run

```sh
pnpm dev                          # start the app and leave it idle
scripts/bench-overhead.sh         # 10 minutes, samples every 5 s, exits non-zero over budget
```

The script reads the app process's accumulated CPU time (exact over the window) and its
resident memory. It does not include child processes, so the short-lived `top` helper is
accounted for separately below.

### Known cost of the energy-impact helper

`top -l 2 -s 1 -n 30 -o power -stats pid,power` costs about 0.6 CPU-seconds per call
(measured on the reference machine: 0.09 s user + 0.53-0.60 s system). It runs every 60
seconds, which adds roughly 1% of one core on top of the app's own CPU. At the 30-second
cadence in the design it would add about 2%, which is why the default is 60 seconds. If the
combined figure is still over budget, disable energy sampling or lengthen the interval
(`CollectorTimings::slow`).

### Results

| Date    | Machine / macOS | Window | App CPU avg | App RSS avg / max | `top` helper (est.) | Verdict          |
| ------- | --------------- | ------ | ----------- | ----------------- | ------------------- | ---------------- |
| pending |                 | 10 min |             |                   |                     | not yet measured |

### Query benchmark (task 6.1)

Seeded with 30 days of rollups plus 48 hours of raw samples
(`cargo test -- --ignored seeded_thirty_day_history`). Numbers from the last run are in the
pull request.
