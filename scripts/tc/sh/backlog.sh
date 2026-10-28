#!/usr/bin/env bash
# Ported from the scratch backlog-collect.sh (C149): bun tc backlog. Collects every verdict's "Minor (backlog)" section into docs/scratch/design-review/minor-backlog.md (C148), grouped
# by check, newest first. Rewrites the file each run; safe to run any time.
set -u
root="${TC_SCRATCH:?backlog.sh: run it through bun tc backlog}/design-review"
out="$root/minor-backlog.md"
{
  echo "# Minor backlog (C148: the owner reviews these; they block nothing)"
  echo
  echo "Collected $(date '+%Y-%m-%d %H:%M') from the art director's verdicts by bun tc backlog. Each line names its frame in the check's folder."
  for v in $(ls -t "$root"/checks/*/verdict.md); do
    section="$(awk 'BEGIN{p=0} /^[#*-]*[[:space:]]*\**Minor \(backlog\)/{p=1; next} p && /^(#|\*\*[A-Z]|MERGE:|Checked)/{exit} p' "$v" | sed '/^[[:space:]]*$/d')"
    [[ -n "$section" ]] || continue
    echo
    echo "## $(basename "$(dirname "$v")")"
    echo "$section"
  done
} > "$out.tmp" && mv "$out.tmp" "$out"
echo "$out: $(grep -c '^## ' "$out") checks"
