#!/bin/sh
# Opt-in Linux verification for a shared, memory-constrained workstation.
set -eu

# Require a user manager with delegated cgroup v2 memory and CPU controls.
# Leave headroom for the desktop/agent. This is a snapshot, not a reservation.
available=$(awk '/^MemAvailable:/ { print int($2 / 1024) }' /proc/meminfo)
budget=$((available - 768))
if [ "$budget" -lt 896 ]; then
    echo "Insufficient memory for local checks. Use a larger runner." >&2
    exit 1
fi
if [ "$budget" -gt 2048 ]; then budget=2048; fi
cpu=$(awk '/^Cpus_allowed_list:/ { split($2, ids, /[,-]/); print ids[1] }' /proc/self/status)

# A single named scope also rejects overlapping invocations across worktrees.
# Inherit the caller's environment and directory, including the local npm path.
exec systemd-run --user --scope --quiet --collect --unit=portfolio-verify \
    --property="MemoryMax=${budget}M" --property=MemorySwapMax=0 \
    --property=CPUQuota=100% \
    taskset -c "$cpu" sh -ec '
        group=/sys/fs/cgroup$(sed -n "s/^0:://p" /proc/self/cgroup)
        read -r quota period < "$group/cpu.max"
        if [ "$(cat "$group/memory.max")" != "$1" ] ||
           [ "$(cat "$group/memory.swap.max")" != 0 ] ||
           [ "$quota" != "$period" ]; then
            echo "Required resource limits are unavailable. Stopping." >&2
            exit 1
        fi
        export RAYON_NUM_THREADS=1
        npm test
        npm run lint
        npm run build
    ' verify "$((budget * 1024 * 1024))"
