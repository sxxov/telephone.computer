#!/usr/bin/env bash
# The full gate (ported from the scratch gate3.sh and gate2.sh, C149), parallel: with --rebase first rebase onto main and
# install (gate2); then the static checks side by side and every messenger, contracts and snapshot test file in its own
# process, GATE_JOBS at a time. Verdict lines: files=N fail=M, then GATE_OK, GATE_FAIL or REBASE_FAIL.
# Usage (through bun tc gate --full [--rebase] <worktree>): gate.sh <worktree> [--rebase]
set -u
wt="${1:?gate.sh: pass the worktree}"; rebase=0; [[ "${2:-}" == --rebase ]] && rebase=1
jobs="${GATE_JOBS:-6}"
cd "$wt" || { echo "no worktree $wt"; exit 2; }
start=$(date +%s)
if [[ $rebase == 1 ]]; then
  if ! git rebase -q main; then echo "REBASE_FAIL"; exit 1; fi
  bun install --frozen-lockfile --ignore-scripts > /dev/null 2>&1 || { echo "install failed"; echo "GATE_FAIL"; exit 1; }
fi
logs="$(mktemp -d)"
# Static checks side by side: each writes its own log and exit code.
( bun --no-env-file scripts/guard.ts > "$logs/guard.log" 2>&1; echo $? > "$logs/guard.rc" ) &
for script in format:check lint typecheck typecheck:mobile knip; do
  ( bun --no-env-file run "$script" > "$logs/$script.log" 2>&1; echo $? > "$logs/$script.rc" ) &
done
# Test files, each alone in its own bun process, several at once.
{
  find tests/client/messenger -name '*.test.ts'
  find tests/common/contracts -name '*.test.ts' 2>/dev/null
  ls tests/scripts/snapshots.unit.test.ts tests/scripts/brand-art*.test.ts 2>/dev/null
} | sort -u > "$logs/files"
export logs
xargs -P "$jobs" -I{} sh -c 'f="$1"; out="$logs/$(echo "$f" | tr / _).log"; if bun --no-env-file test "$f" > "$out" 2>&1; then rm -f "$out"; else echo "FAIL $f"; fi' _ {} < "$logs/files" > "$logs/test-fails"
wait
# A file that failed under the parallel load runs once more, alone and with nothing else running; it passes only if
# it passes then (5 s test timeouts trip under load, 2026-10-19). Each retry is printed, so nothing hides.
if [[ -s "$logs/test-fails" ]]; then
  while read -r _ f; do
    if bun --no-env-file test "$f" > "$logs/retry.log" 2>&1; then echo "RETRIED-PASS $f"; else echo "FAIL $f"; fi
  done < "$logs/test-fails" > "$logs/test-fails.after"
  mv "$logs/test-fails.after" "$logs/test-fails"
fi
bad=0
for check in guard format:check lint typecheck typecheck:mobile knip; do
  rc="$(cat "$logs/$check.rc" 2>/dev/null || echo 99)"
  if [[ "$rc" != 0 ]]; then echo "FAIL $check"; tail -30 "$logs/$check.log"; bad=1; fi
done
n=$(wc -l < "$logs/files" | tr -d ' ')
fail=$(grep -c '^FAIL' "$logs/test-fails" || true)
cat "$logs/test-fails"
echo "files=$n fail=$fail seconds=$(( $(date +%s) - start ))"
if (( fail > 0 || bad > 0 )); then echo "logs: $logs"; echo "GATE_FAIL"; exit 1; fi
rm -rf "$logs"
echo "GATE_OK"
