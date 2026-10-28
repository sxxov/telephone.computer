#!/usr/bin/env bash
# Ported from the scratch prune-captures.sh (C149): bun tc prune [--dry-run]. Frees the disk the capture loop fills (docs/scratch/design-review was 4.6 GB, 7,832 images, on 2026-10-29). Keeps every
# request.md, verdict.md and the art director's crops (z-ad-*); removes only frames and videos that are done with:
#   - in checks/<id>/ whose verdict.md is older than PRUNE_CHECK_H hours (default 6): *.jpg *.png *.mp4 *.mov, except z-ad-*;
#   - in fixes/ and agents/rec-out/: frames and videos not touched for PRUNE_FIX_H hours (default 24).
# Prints what it would remove with --dry-run. Owner-authorised target (disk cleanup, 2026-10-28).
set -u
root="${TC_SCRATCH:?prune.sh: run it through bun tc prune}"
dry=0; [[ "${1:-}" == --dry-run ]] && dry=1
check_h="${PRUNE_CHECK_H:-6}"; fix_h="${PRUNE_FIX_H:-24}"
before="$(df -k / | awk 'NR==2 {print $4}')"
list="$(mktemp)"
for v in "$root"/design-review/checks/*/verdict.md; do
  [[ -n "$(find "$v" -mmin +$((check_h * 60)) 2> /dev/null)" ]] || continue
  find "$(dirname "$v")" -maxdepth 2 -type f \( -name '*.jpg' -o -name '*.png' -o -name '*.mp4' -o -name '*.mov' \) ! -name 'z-ad-*' >> "$list"
done
for d in "$root/design-review/fixes" "$root/agents/rec-out"; do
  [[ -d "$d" ]] && find "$d" -type f \( -name '*.jpg' -o -name '*.png' -o -name '*.mp4' -o -name '*.mov' \) -mmin +$((fix_h * 60)) >> "$list"
done
n="$(wc -l < "$list" | tr -d ' ')"
bytes="$(tr '\n' '\0' < "$list" | xargs -0 stat -f %z 2> /dev/null | awk '{s += $1} END {printf "%.0f", s / 1048576}')"
if [[ $dry == 1 ]]; then echo "would remove $n files, ${bytes:-0} MB"; head -5 "$list"; rm -f "$list"; exit 0; fi
tr '\n' '\0' < "$list" | xargs -0 rm -f
find "$root/design-review/fixes" -type d -empty -delete 2> /dev/null
rm -f "$list"
after="$(df -k / | awk 'NR==2 {print $4}')"
echo "removed $n files (${bytes:-0} MB); free space $((before / 1048576)) GiB -> $((after / 1048576)) GiB"
