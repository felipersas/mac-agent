#!/usr/bin/env bash
# Measures the running app's own CPU and memory over a window and checks them against
# the collector budget (< 1% of one core, < 60 MB). Used for task 6.2 of metrics-collector.
#
# Usage: scripts/bench-overhead.sh [-p PID] [-d SECONDS] [-i SECONDS]
#   -p  PID of the app process (default: `pgrep -x mac-agent-desktop`)
#   -d  duration in seconds (default 600 = 10 minutes)
#   -i  sampling interval in seconds (default 5)
#
# CPU is computed from the process's accumulated CPU time, which is exact over the
# window (unlike the decayed %cpu column of `ps`). Memory is resident set size.
# Child processes (the sidecar, the short-lived `top` helper) are not included; see
# docs/benchmarks.md for how their cost is accounted for.
set -euo pipefail

pid=""
duration=600
interval=5
while getopts "p:d:i:" opt; do
  case "$opt" in
    p) pid="$OPTARG" ;;
    d) duration="$OPTARG" ;;
    i) interval="$OPTARG" ;;
    *) echo "usage: $0 [-p PID] [-d SECONDS] [-i SECONDS]" >&2; exit 2 ;;
  esac
done

if [[ -z "$pid" ]]; then
  pid="$(pgrep -x mac-agent-desktop | head -n1 || true)"
fi
if [[ -z "$pid" ]] || ! kill -0 "$pid" 2>/dev/null; then
  echo "app process not found; start the app first or pass -p PID" >&2
  exit 2
fi

# Prints "<cpu seconds> <rss kilobytes>" for the process.
read_sample() {
  ps -o time=,rss= -p "$pid" | awk '{
    n = split($1, t, ":"); secs = 0
    for (i = 1; i <= n; i++) secs = secs * 60 + t[i]
    print secs, $2
  }'
}

read -r cpu_start _ < <(read_sample)
wall_start=$(date +%s)
samples=0
rss_sum=0
rss_max=0

end=$((wall_start + duration))
while (( $(date +%s) < end )); do
  sleep "$interval"
  if ! kill -0 "$pid" 2>/dev/null; then
    echo "app process exited during the measurement" >&2
    exit 1
  fi
  read -r _ rss < <(read_sample)
  samples=$((samples + 1))
  rss_sum=$((rss_sum + rss))
  (( rss > rss_max )) && rss_max=$rss
done

read -r cpu_end _ < <(read_sample)
wall_end=$(date +%s)

awk -v cs="$cpu_start" -v ce="$cpu_end" -v ws="$wall_start" -v we="$wall_end" \
    -v n="$samples" -v rs="$rss_sum" -v rm="$rss_max" 'BEGIN {
  wall = we - ws
  cpu_pct = (wall > 0) ? 100 * (ce - cs) / wall : 0
  rss_avg_mb = (n > 0) ? rs / n / 1024 : 0
  rss_max_mb = rm / 1024
  printf "window:      %d s, %d samples\n", wall, n
  printf "cpu average: %.2f %% of one core (budget < 1.00)\n", cpu_pct
  printf "rss average: %.1f MB (budget < 60)\n", rss_avg_mb
  printf "rss maximum: %.1f MB\n", rss_max_mb
  ok = (cpu_pct < 1.0 && rss_avg_mb < 60)
  printf "result:      %s\n", ok ? "WITHIN BUDGET" : "OVER BUDGET"
  exit ok ? 0 : 1
}'
