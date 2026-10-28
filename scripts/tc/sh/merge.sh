#!/usr/bin/env bash
# Merge one judged commit into main, the only way the orchestrator merges a card (2026-10-28):
#   bun tc merge <commit> <label>   (ported from the scratch merge-card.sh, C149)
# 1. A temporary worktree part/<label> at <commit>; gate.sh --rebase rebases it onto main and runs the full C116 gate.
# 2. Stops unless the gate's LAST line is exactly GATE_OK (a red gate once reached main through `set -e`, which the
#    Bash tool does not honour: every step here is an explicit check).
#    A file that failed only under load can be rerun alone: RERUN_ALONE=1 reruns the FAIL files one by one on the same
#    tree and continues only if each passes; the reruns are printed for the ledger.
# 3. Rewrites the agents' Sonnet trailers to the session's Opus one, checks the tree did not change, fast-forwards
#    main, removes the worktree and branch, and fast-forwards UL-31 (main's Metro tree).
# Prints MERGED <new main head> or STOP <reason>. The ledger entry is written by hand after.
set -u
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
commit="${1:?merge.sh: pass the commit}"; label="${2:?merge.sh: pass the label}"
repo="${TC_MAIN_ROOT:?merge.sh: run it through bun tc merge}"
agents="${TC_AGENTS:?}"
wt="${TC_WORKTREES:?}/part-$label"
log="$agents/gate-$label.log"
stop() { echo "STOP $*"; exit 1; }
cd "$repo" || stop "no repo"
[[ "$(git rev-parse --abbrev-ref HEAD)" == main ]] || stop "main worktree is not on main"
[[ -z "$(git status --porcelain)" ]] || stop "main worktree is dirty"
git rev-parse -q --verify "$commit^{commit}" > /dev/null || stop "no commit $commit"
git worktree add -q -b "part/$label" "$wt" "$commit" || stop "worktree add failed"
cleanup() { git -C "$repo" worktree remove --force "$wt" 2> /dev/null; git -C "$repo" branch -D -q "part/$label" 2> /dev/null; }
GATE_JOBS="${GATE_JOBS:-4}" HEAVY_MIN_GIB="${HEAVY_MIN_GIB:-1.5}" "$here/heavy.sh" \
  "$here/gate.sh" "$wt" --rebase > "$log" 2>&1
last="$(tail -1 "$log")"
echo "gate: $(grep -E '^files=' "$log" | tail -1) last=$last"
if [[ "$last" != GATE_OK ]]; then
  fails="$(grep -E '^FAIL ' "$log" | awk '{print $2}')"
  logsdir="$(grep '^logs: ' "$log" | tail -1 | sed 's/^logs: //')"
  statics=""; for rc in "$logsdir"/*.rc; do [[ -f "$rc" && "$(cat "$rc")" != 0 ]] && statics="$statics $(basename "$rc" .rc)"; done
  if [[ "${RERUN_ALONE:-0}" == 1 && "$last" == GATE_FAIL && -n "$fails" && -z "$statics" ]]; then
    for f in $fails; do
      if (cd "$wt" && bun --no-env-file test "$f" > /dev/null 2>&1); then echo "RERUN-ALONE-PASS $f"
      else cleanup; stop "$f fails alone too (log $log)"; fi
    done
  else
    cleanup; stop "gate $last (log $log; static failures: ${statics:-none})"
  fi
fi
cd "$wt" || stop "no worktree"
t0="$(git rev-parse HEAD^{tree})"
git rebase -q --exec 'git log -1 --format=%B | sed "s/${TC_TRAILER_FROM:?}/${TC_TRAILER_TO:?}/" | git commit -q --amend -F -' main \
  || { cd "$repo"; cleanup; stop "trailer rewrite failed"; }
t1="$(git rev-parse HEAD^{tree})"
[[ "$t0" == "$t1" ]] || { cd "$repo"; cleanup; stop "tree changed in the trailer rewrite"; }
head="$(git rev-parse HEAD)"
cd "$repo" || stop "no repo"
git merge --ff-only -q "$head" || { cleanup; stop "main moved: fast-forward failed"; }
cleanup
git -C "${TC_WORKTREES}/${TC_MAIN_METRO_TREE:?}" merge --ff-only -q main 2> /dev/null || echo "note: ${TC_MAIN_METRO_TREE} not fast-forwarded"
echo "MERGED $(git rev-parse --short HEAD) ($(git log --oneline main@{1}..main | wc -l | tr -d ' ') commits)"
