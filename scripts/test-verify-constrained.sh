#!/bin/sh
# Integration smoke test for the real Linux user scope, with no application build.
set -eu
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
export PATH="$dir:$PATH" VERIFY_LOG="$dir/log"
cat > "$dir/npm" <<'EOF'
#!/bin/sh
set -eu
echo "$*" >> "$VERIFY_LOG"
test "$RAYON_NUM_THREADS" = 1
grep -Eq '^Cpus_allowed_list:[[:space:]]+[0-9]+$' /proc/self/status
if [ "$*" = test ]; then
    # A second checkout must not be able to start another suite.
    if systemd-run --user --scope --quiet --collect --unit=portfolio-verify true 2>/dev/null; then
        exit 2
    fi
fi
if [ "$*" = "${FAIL_AT:-}" ]; then exit 42; fi
EOF
chmod +x "$dir/npm"
sh scripts/verify-constrained.sh
printf '%s\n' test 'run lint' 'run build' | diff - "$VERIFY_LOG"
: > "$VERIFY_LOG"
code=0
FAIL_AT='run lint' sh scripts/verify-constrained.sh || code=$?
test "$code" -eq 42
printf '%s\n' test 'run lint' | diff - "$VERIFY_LOG"
# Simulate a host with only 1 GiB available. No command may be admitted.
cat > "$dir/awk" <<'EOF'
#!/bin/sh
echo 1024
EOF
chmod +x "$dir/awk"
: > "$VERIFY_LOG"
if sh scripts/verify-constrained.sh 2>"$dir/refusal"; then exit 1; fi
grep -q "Insufficient memory" "$dir/refusal"
test ! -s "$VERIFY_LOG"
echo "Limits, low memory, overlap rejection, sequence and fail-fast checks passed."
