#!/usr/bin/env bash
# rec.sh: reaches a screen, records it and gives frames in seconds, with every step timed. No Maestro anywhere.
# Ported from the scratch rec.sh (C149): run it through `bun tc rec`, which books the device and sets the TC_* settings.
#
#   bun tc rec <android|ios> <light|dark|light-large|dark-large> <name> <route-or-url>
#       [--secs N] [--before S] [--tap SPEC ...] [--long SPEC] [--swipe SPEC] [--expect REGEX] [--out DIR] [--fps 10] [--still] [--stop-driver]
#
#   --secs N       seconds recorded after the link opens (default 3); the recording always runs 1.5 s past the last tap
#   --before S     seconds recorded before the link opens (default 0.5: five frames at 10 fps show the old screen)
#   --tap SPEC     a tap, repeatable. SPEC = X,Y@T   X,Y in device pixels on Android and points on iOS (402x874), or
#                  fractions of the screen when both are 1 or less (0.5,0.9); T seconds after the link opens (default 0)
#                  or  text:REGEX@T   taps the centre of the first on-screen element whose label/text matches REGEX
#                  (text:REGEX#2@T the second match, as the stack's two "Falcon team" tabs need)
#   --long SPEC    a long press (0.9 s), SPEC as --tap
#   --type TEXT@T  types TEXT into the focused field at T seconds after the link (tap the field first with --tap)
#   --swipe X1,Y1,X2,Y2@T   a swipe (0.3 s), coordinates as --tap (fractions when all are 1 or less): a scroll is
#                  --swipe 0.5,0.7,0.5,0.3@1
#   --expect REGEX the screen must show an element whose label/text matches REGEX (re.search) when the recording ends;
#                  otherwise the files are named .WRONG-SCREEN, what was on screen is printed, and the exit code is 3
#                  (like load-video.sh). Android: `uiautomator dump` (about 2 s, and it fails while the app animates
#                  without pause); iOS: the XCTest runner's view hierarchy (about 0.2 s).
#   --expect-ocr REGEX  the same check on a screenshot read by tesseract (either platform, about 0.4 s on Android, 0.8 s on iOS;
#                  case-insensitive; reads what is drawn, not accessibility labels, and a misread letter can fail it)
#   --out DIR      default docs/scratch/agents/rec-out (TC_REC_OUT)
#   --fps N        frames per second cut from the video (default 10)
#   --still        no video: look, link, wait --secs (default 1.5), taps, then one screenshot (<name>.png and a 600 px
#                  <name>-001.jpg); the same --expect check. shot.sh stays the tool that writes the review board.
#   --metro PORT   point the device's dev client at the Metro on PORT first (default $REC_METRO): the dev clients are shared
#                  and other agents re-point them, so pass it on the first capture of every hold (about 8 s, METRO_WAIT)
#   --stop-driver  iOS only: stop the XCTest runner (ios-driver.sh) at the end. Taps and --expect on iOS need it; it takes
#                  5-7 s to start, stays up for the rest of the slot hold (device.sh stops it when the hold ends and
#                  starts), so put several captures in one hold: bun tc devices book ios -- bash -c 'bun tc rec …; bun tc rec …'. Maestro
#                  cannot run while it is up: run `ios-driver.sh stop` first when one hold uses both.
#
# Output: <out>/<name>.mp4, <out>/<name>-NNN.jpg (600 px wide), <out>/<name>-sheet.jpg; prints the first and last frame.
# A route without a scheme gets telephone-computer://; a route of - opens nothing (the screen as it is: edit-to-see). Works on an app that is already running (a dev client on Metro
# 8086): the deep link is all that changes the screen. Run it inside the slot (bun tc rec books it).
# Env (set by bun tc from scripts/tc/config.ts): TC_APP, TC_ANDROID_SERIAL, TC_IOS_UDID, TC_IOS_DRIVER_PORT, TC_AGENTS, TC_REC_OUT; LOOK_WAIT (0.8 s after a changed look on Android; 0.5 s was enough).
# Exit codes: 0 ok, 2 usage, 3 wrong screen, 4 no recording / device problem.
set -u
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
agents="${TC_AGENTS:?rec.sh: run it through bun tc (bun tc rec ...)}"
app="${TC_APP:?}"
serial="${TC_ANDROID_SERIAL:?}"
udid="${TC_IOS_UDID:?}"
port="${TC_IOS_DRIVER_PORT:?}"

usage() { sed -n '2,/^set -u/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//' >&2; exit 2; }
[[ $# -ge 4 ]] || usage
platform="$1"; look="$2"; name="$3"; link="$4"; shift 4
metro="${REC_METRO:-}"; secs=""; before=0.5; expect_ocr=""; out="${TC_REC_OUT:?}"; fps=10; still=0; expect=""; stop_driver=0
taps=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --secs) secs="$2"; shift 2;;
    --before) before="$2"; shift 2;;
    --tap) taps+=("tap|$2"); shift 2;;
    --long) taps+=("long|$2"); shift 2;;
    --swipe) taps+=("swipe|$2"); shift 2;;
    --type) taps+=("type|$2"); shift 2;;
    --expect) expect="$2"; shift 2;;
    --expect-ocr) expect_ocr="$2"; shift 2;;
    --out) out="$2"; shift 2;;
    --fps) fps="$2"; shift 2;;
    --still) still=1; shift;;
    --stop-driver) stop_driver=1; shift;;
    --metro) metro="$2"; shift 2;;
    *) echo "tc rec: unknown option $1" >&2; usage;;
  esac
done
[[ "$platform" == android || "$platform" == ios ]] || { echo "tc rec: platform is android or ios" >&2; exit 2; }
appearance="${look%%-*}"; large=0; [[ "$look" == *-large ]] && large=1
[[ "$appearance" == light || "$appearance" == dark ]] || { echo "tc rec: look is light, dark, light-large or dark-large" >&2; exit 2; }
[[ -n "$secs" ]] || { [[ $still == 1 ]] && secs=1.5 || secs=3; }
if [[ "$link" != *://* && "$link" != - ]]; then link="telephone-computer://${link#/}"; fi
mkdir -p "$out"
# Frames are named by <name> alone: a second run with the same name (say, dark after light) replaces the first.
ls "$out/$name"-0*.jpg > /dev/null 2>&1 && echo "rec: note: replacing earlier frames named $name in $out (give each look its own name to keep both)" >&2

# ---- clock and step timing -------------------------------------------------------------------------------------
if [[ -n "${EPOCHREALTIME:-}" ]]; then now() { local t="$EPOCHREALTIME"; echo "${t/,/.}"; }
else now() { perl -MTime::HiRes=time -e 'printf "%.3f\n", time'; }; fi
elapsed() { awk -v a="$1" -v b="$2" 'BEGIN { printf "%.2f", b - a }'; }
t_start="$(now)"; t_last="$t_start"
step() { local t; t="$(now)"; printf 'rec: %-10s %6ss  %s\n' "$1" "$(elapsed "$t_last" "$t")" "${2:-}"; t_last="$t"; }
sleep_until() { # sleep_until <rel seconds after t_link>
  local want="$1" t d; t="$(now)"; d="$(awk -v a="$t_link" -v w="$want" -v n="$t" 'BEGIN { d = a + w - n; if (d > 0) printf "%.3f", d; else print 0 }')"
  [[ "$d" == 0 ]] || sleep "$d"
}
fail() { echo "tc rec: $*" >&2; exit 4; }

# ---- platform primitives ---------------------------------------------------------------------------------------
adbs() { adb -s "$serial" "$@"; }
drv() { curl -s -m 10 -X POST -H 'Content-Type: application/json' -d "${2:-{\}}" "http://127.0.0.1:$port/$1"; }
screen_w=0; screen_h=0
set_look() {
  if [[ "$platform" == android ]]; then
    # A window out of touch mode draws Android's focus highlight on the first focusable view, which read as a stuck press
    # band in the v0.1 captures (S3, 2026-10-29): one touch in the status bar's corner puts it back in touch mode.
    if adbs shell dumpsys window 2> /dev/null | grep -q 'mInTouchMode=false'; then adbs shell input tap 2 2; sleep 0.2; fi
    local want before after
    want=$([[ $appearance == dark ]] && echo yes || echo no)
    before="$(adbs shell cmd uimode night | tr -d '\r') $(adbs shell settings get system font_scale | tr -d '\r')"
    adbs shell cmd uimode night "$want" > /dev/null
    adbs shell settings put system font_scale "$([[ $large == 1 ]] && echo 1.3 || echo 1.0)"
    after="$(adbs shell cmd uimode night | tr -d '\r') $(adbs shell settings get system font_scale | tr -d '\r')"
    # A changed look reaches the app a moment later; without this the first frames show the old one.
    [[ "$before" != "$after" ]] && sleep "${LOOK_WAIT:-0.8}"
    local wm; wm="$(adbs shell wm size | tr -d '\r' | grep -oE '[0-9]+x[0-9]+' | tail -1)"
    screen_w="${wm%x*}"; screen_h="${wm#*x}"
  else
    xcrun simctl ui "$udid" appearance "$appearance" &
    xcrun simctl ui "$udid" content_size "$([[ $large == 1 ]] && echo extra-extra-extra-large || echo large)" > /dev/null &
    wait
    screen_w=402; screen_h=874
  fi
}
ensure_driver() { # iOS: the XCTest runner (taps, view hierarchy). Maestro's `maestro test` kills it, so check every time.
  "$here/ios-driver.sh" start > /dev/null || fail "iOS XCTest runner did not start ($agents/rec-tool/driver.log)"
  local di; di="$(curl -s -m 3 "http://127.0.0.1:$port/deviceInfo")"
  [[ "$di" =~ \"widthPoints\":([0-9]+) ]] && screen_w="${BASH_REMATCH[1]}"
  [[ "$di" =~ \"heightPoints\":([0-9]+) ]] && screen_h="${BASH_REMATCH[1]}"
}
dump_screen() { # prints the screen dump on stdout (iOS JSON, Android XML)
  if [[ "$platform" == ios ]]; then
    drv viewHierarchy '{"appIds":["'$app'"],"excludeKeyboardElements":false}'
  else
    local d i
    for i in 1 2 3; do
      d="$(adbs exec-out uiautomator dump /dev/tty 2> /dev/null)"
      [[ "$d" == *"<hierarchy"* ]] && { printf '%s' "$d"; return 0; }
      sleep 0.4  # "could not get idle state": the app is still animating
    done
    return 1
  fi
}
start_recorder() {
  local base="$out/.$name.$$"
  if [[ "$platform" == ios ]]; then
    video_tmp="${TMPDIR:-/tmp}/rec-$$.mov"; rm -f "$video_tmp"
    xcrun simctl io "$udid" recordVideo --codec=h264 --force "$video_tmp" > "$base.rec.log" 2>&1 & rec_pid=$!
    for _ in $(seq 1 80); do grep -q 'Recording started' "$base.rec.log" 2> /dev/null && break; sleep 0.05; done
  else
    local w=720 h
    h=$(( (w * screen_h / screen_w + 1) / 2 * 2 ))
    adbs shell rm -f /sdcard/rec.mp4
    local limit; limit="$(awk -v a="$before" -v b="$secs" -v m="$tap_max" 'BEGIN { l = int(a + b + m + 20); if (l > 180) l = 180; print l }')"
    adbs shell "echo \$\$ > /data/local/tmp/rec.pid; exec screenrecord --size ${w}x${h} --time-limit $limit /sdcard/rec.mp4" > "$base.rec.log" 2>&1 & rec_pid=$!
    for _ in $(seq 1 80); do adbs shell '[ -s /sdcard/rec.mp4 ]' 2> /dev/null && break; sleep 0.05; done
  fi
  rec_log="$base.rec.log"
}
stop_recorder() {
  if [[ "$platform" == ios ]]; then
    kill -INT "$rec_pid" 2> /dev/null; wait "$rec_pid" 2> /dev/null
    [[ -s "$video_tmp" ]] && mv "$video_tmp" "$video"
  else
    adbs shell 'kill -INT $(cat /data/local/tmp/rec.pid)' > /dev/null 2>&1; wait "$rec_pid" 2> /dev/null
    adbs pull /sdcard/rec.mp4 "$video" > /dev/null 2>&1
  fi
  rm -f "$rec_log"
}
point_metro() { # the shared dev client loads this agent's bundle; the pointer is noted for the next capture's warning
  local url="exp+telephone-computer://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A$metro"
  if [[ "$platform" == ios ]]; then xcrun simctl openurl "$udid" "$url" > /dev/null 2>&1
  else adbs reverse "tcp:$metro" "tcp:$metro" > /dev/null; adbs shell am start -a android.intent.action.VIEW -d "$url" > /dev/null 2>&1; fi
  sleep "${METRO_WAIT:-12}"
  echo "$metro $(date +%s) $$" > "$agents/.devclient.$platform"
}
open_link() {
  if [[ "$platform" == ios ]]; then xcrun simctl openurl "$udid" "$link" > /dev/null 2>&1
  else adbs shell am start -a android.intent.action.VIEW -d "$link" "$app" > /dev/null 2>&1; fi
}
do_tap() { # do_tap X Y [seconds held] (pixels/points)
  local hold="${3:-0.05}"
  if [[ "$platform" == ios ]]; then drv touch '{"x":'"$1"',"y":'"$2"',"duration":'"$hold"'}' > /dev/null
  elif [[ "$hold" == 0.05 ]]; then adbs shell input tap "${1%.*}" "${2%.*}"
  else adbs shell input swipe "${1%.*}" "${2%.*}" "${1%.*}" "${2%.*}" "$(awk -v h="$hold" 'BEGIN { printf "%d", h * 1000 }')"; fi
}
do_type() { # do_type TEXT: into the focused field
  if [[ "$platform" == ios ]]; then
    drv inputText "$(python3 -I -c 'import json, sys; print(json.dumps({"text": sys.argv[1], "appIds": [sys.argv[2]]}))' "$1" "$app")" > /dev/null
  else adbs shell input text "$(printf '%s' "$1" | sed 's/ /%s/g')"; fi
}
do_swipe() { # do_swipe X1 Y1 X2 Y2
  if [[ "$platform" == ios ]]; then
    drv swipe '{"appId":"'$app'","startX":'"$1"',"startY":'"$2"',"endX":'"$3"',"endY":'"$4"',"duration":0.3,"appIds":["'$app'"]}' > /dev/null
  else adbs shell input swipe "${1%.*}" "${2%.*}" "${3%.*}" "${4%.*}" 300; fi
}
frac() { # frac VALUE SIZE: a value of 1 or less is a fraction of the screen
  awk -v v="$1" -v n="$2" 'BEGIN { if (v <= 1) printf "%.1f", v * n; else printf "%.1f", v }'
}
resolve_tap() { # resolve_tap KIND|SPEC → sets tap_kind tap_x tap_y tap_t (and tap_x2 tap_y2 for a swipe); text: looks the element up when the tap happens
  local spec="$1"
  tap_kind="${spec%%|*}"; spec="${spec#*|}"
  tap_t=0; [[ "$spec" == *@* ]] && { tap_t="${spec##*@}"; spec="${spec%@*}"; }
  tap_text=""; tap_x=""; tap_y=""; tap_x2=""; tap_y2=""; type_text=""
  [[ "$tap_kind" == type ]] && { type_text="$spec"; return 0; }
  if [[ "$spec" == text:* ]]; then
    tap_text="${spec#text:}"; tap_nth=1
    [[ "$tap_text" =~ ^(.*)#([0-9]+)$ ]] && { tap_text="${BASH_REMATCH[1]}"; tap_nth="${BASH_REMATCH[2]}"; }
  elif [[ "$tap_kind" == swipe ]]; then
    local a b c d; IFS=, read -r a b c d <<< "$spec"
    tap_x="$(frac "$a" "$screen_w")"; tap_y="$(frac "$b" "$screen_h")"; tap_x2="$(frac "$c" "$screen_w")"; tap_y2="$(frac "$d" "$screen_h")"
  else
    tap_x="$(frac "${spec%,*}" "$screen_w")"; tap_y="$(frac "${spec#*,}" "$screen_h")"
    # fractions apply only when both are 1 or less
    awk -v x="${spec%,*}" -v y="${spec#*,}" 'BEGIN { exit !(x <= 1 && y <= 1) }' || { tap_x="${spec%,*}"; tap_y="${spec#*,}"; }
  fi
}
tap_max=0
for spec in ${taps[@]+"${taps[@]}"}; do
  spec="${spec#*|}"; t=0; [[ "$spec" == *@* ]] && t="${spec##*@}"
  tap_max="$(awk -v a="$tap_max" -v b="$t" 'BEGIN { print (b > a) ? b : a }')"
done

# ---- run -------------------------------------------------------------------------------------------------------
video="$out/$name.mp4"; rm -f "$video" "$out/$name.WRONG-SCREEN.mp4" "$out/$name-"[0-9]*.jpg "$out/$name-sheet.jpg"
fab="$("$here/devfab.sh" "$platform" hide 2> /dev/null || echo failed)"
[[ "$fab" == changed ]] && echo "rec: the dev build's floating tools button is hidden from the app's next start; this capture may still show it" >&2
if [[ -n "$metro" ]]; then point_metro; step metro "dev client on Metro $metro"
else
  last="$(cat "$agents/.devclient.$platform" 2> /dev/null)"
  echo "rec: no --metro: the dev client shows whatever bundle it last loaded (rec.sh last pointed it at Metro ${last%% *}); pass --metro <your port> on the first capture of a hold" >&2
fi
# Provenance: which tree the frames ran (the dev clients are shared; a verdict once doubted a run's bundle). The Metro
# on the port this capture uses (or last used) names its worktree; its commit and a dirty mark go beside the frames.
prov_port="${metro:-$(cut -d' ' -f1 "$agents/.devclient.$platform" 2> /dev/null)}"
prov="unknown"
if [[ -n "$prov_port" ]]; then
  ppid_="$(lsof -nP -tiTCP:"$prov_port" -sTCP:LISTEN 2> /dev/null | head -1)"
  pdir="$( [[ -n "$ppid_" ]] && lsof -a -p "$ppid_" -d cwd -Fn 2> /dev/null | sed -n 's/^n//p' | head -1)"
  if [[ -n "$pdir" ]] && git -C "$pdir" rev-parse --short HEAD > /dev/null 2>&1; then
    ptop="$(git -C "$pdir" rev-parse --show-toplevel)"  # pathspecs below are from the top, not the Metro's subfolder
    prov="Metro $prov_port, $ptop @ $(git -C "$ptop" rev-parse --short HEAD)$( [[ -n "$(git -C "$ptop" status --porcelain --untracked-files=no -- packages ':!packages/client/messenger/.maestro' 2> /dev/null)" ]] && echo '+uncommitted')"
  fi
fi
echo "rec: bundle $prov" >&2
printf 'platform=%s look=%s route=%s bundle=%s at=%s\n' "$platform" "$look" "$link" "$prov" "$(date '+%F %T')" > "$out/$name.meta"
set_look; step look "$platform $look, devfab $fab"
need_driver=0
if [[ "$platform" == android && ( -n "$expect" || "${taps[*]-}" == *text:* ) ]]; then
  # Maestro's Android driver (dev.mobile.maestro) stays alive after `maestro test` and keeps the one UiAutomation
  # connection, so `uiautomator dump` is "Killed" until it is stopped (seen 2026-10-28). Maestro starts it again itself.
  if adbs shell 'ps -A' | grep -q 'dev.mobile.maestro'; then
    adbs shell am force-stop dev.mobile.maestro.test; adbs shell am force-stop dev.mobile.maestro; step uia "stopped Maestro's lingering driver"
  fi
fi
[[ "$platform" == ios ]] && { [[ -n "$expect" || ${#taps[@]} -gt 0 ]] && need_driver=1; }
[[ "$platform" == android ]] && need_driver=0
if [[ $need_driver == 1 ]]; then ensure_driver; step driver "XCTest runner up (${screen_w}x${screen_h} pt)"; fi

if [[ $still == 0 ]]; then
  start_recorder; step recorder "$platform recording"
  sleep "$before"; step before "${before}s of the old screen"
fi
t_link="$(now)"; if [[ "$link" != - ]]; then open_link; step link "$link"; fi
for spec in ${taps[@]+"${taps[@]}"}; do
  resolve_tap "$spec"
  sleep_until "$tap_t"; step wait "until ${tap_t}s after the link"
  if [[ "$tap_kind" == type ]]; then do_type "$type_text"; step type "${#type_text} characters"; continue; fi
  if [[ -n "$tap_text" ]]; then
    pos="$(dump_screen | python3 -I "$here/rec-ui.py" "$platform" find "$tap_text" "$tap_nth")" || { echo "tc rec: tap text:$tap_text found nothing on screen" >&2; pos=""; }
    [[ -n "$pos" ]] && { tap_x="${pos% *}"; tap_y="${pos#* }"; }
  fi
  if [[ -n "${tap_x:-}" && ( -z "$tap_text" || -n "${pos:-}" ) ]]; then
    case "$tap_kind" in
      swipe) do_swipe "$tap_x" "$tap_y" "$tap_x2" "$tap_y2"; step swipe "($tap_x,$tap_y) to ($tap_x2,$tap_y2)";;
      long) do_tap "$tap_x" "$tap_y" 0.9; step long "($tap_x,$tap_y)${tap_text:+ found by text:$tap_text}";;
      *) do_tap "$tap_x" "$tap_y"; step tap "($tap_x,$tap_y)${tap_text:+ found by text:$tap_text}";;
    esac
  fi
done
end_rel="$secs"
[[ "$tap_max" != 0 ]] && end_rel="$(awk -v a="$secs" -v b="$tap_max" 'BEGIN { b += 1.5; print (b > a) ? b : a }')"
sleep_until "$end_rel"
step settle "until ${end_rel}s after the link"

wrong=0
shot_png() { # shot_png FILE
  if [[ "$platform" == android ]]; then adbs exec-out screencap -p > "$1"
  else local tmp; tmp="$(mktemp -t rec).png"; xcrun simctl io "$udid" screenshot --type=png "$tmp" > /dev/null 2>&1; mv "$tmp" "$1"; fi
}
check() { # prints what is on screen when a check fails; sets wrong=1
  if [[ -n "$expect" ]]; then
    local d; d="$(dump_screen)" || { echo "tc rec: could not read the screen (uiautomator never went idle); --expect not checked (try --expect-ocr)" >&2; d=""; }
    if [[ -n "$d" ]] && ! printf '%s' "$d" | python3 -I "$here/rec-ui.py" "$platform" find "$expect" > /dev/null; then
      echo "tc rec: WRONG SCREEN: nothing on screen matches /$expect/. On screen:" >&2
      printf '%s' "$d" | python3 -I "$here/rec-ui.py" "$platform" list 2> /dev/null | head -12 | sed 's/^/    /' >&2
      wrong=1
    elif [[ -n "$d" && "${EXPECT_DUMP_ONLY:-0}" != 1 ]]; then
      # The view tree also holds screens the stack keeps mounted under the one shown (a frozen page under Chats passed
      # once, 2026-10-29): what matched must also be drawn, so the screenshot is read too (about 0.5 s).
      local png2 words2; png2="$out/.$name.$$.ocr2.png"; shot_png "$png2"
      words2="$(tesseract "$png2" - 2> /dev/null)"; rm -f "$png2"
      if ! printf '%s\n' "$words2" | grep -Eiq "$expect"; then
        echo "tc rec: WRONG SCREEN: /$expect/ is in the view tree but not drawn (a screen under the visible one?). OCR read:" >&2
        printf '%s\n' "$words2" | grep -v '^$' | head -8 | sed 's/^/    /' >&2
        echo "    (if OCR just misreads the words, pass a plainer --expect phrase, or EXPECT_DUMP_ONLY=1)" >&2
        wrong=1
      fi
    fi
  fi
  if [[ -n "$expect_ocr" ]]; then
    local png words; png="$out/.$name.$$.ocr.png"; shot_png "$png"
    words="$(tesseract "$png" - 2> /dev/null)"; rm -f "$png"
    if ! printf '%s\n' "$words" | grep -Eiq "$expect_ocr"; then
      echo "tc rec: WRONG SCREEN: OCR found nothing matching /$expect_ocr/. OCR read:" >&2
      printf '%s\n' "$words" | grep -v '^$' | head -12 | sed 's/^/    /' >&2
      wrong=1
    fi
  fi
  return 0
}
checking=""; [[ -n "$expect$expect_ocr" ]] && checking="${expect:+$expect }${expect_ocr:+ocr:$expect_ocr}"

if [[ $still == 1 ]]; then
  png="$out/$name.png"
  shot_png "$png"; step shot "$png"
  check; [[ -n "$checking" ]] && step check "$checking"
  if [[ $wrong == 1 ]]; then mv "$png" "$out/$name.WRONG-SCREEN.png"; exit 3; fi
  jpg="$out/$name-001.jpg"
  sips -s format jpeg -s formatOptions 78 --resampleWidth 600 "$png" --out "$jpg" > /dev/null
  step jpeg "$jpg"
  echo "rec: total $(elapsed "$t_start" "$(now)")s"
  echo "still: $jpg"
  [[ $stop_driver == 1 && $platform == ios ]] && "$here/ios-driver.sh" stop > /dev/null
  exit 0
fi

# the check reads the screen as the recording ends; it runs while the recorder stops, the video comes over and the frames are cut
check_log="$out/.$name.$$.check"
( check; echo "$wrong" > "$check_log.wrong" ) 2> "$check_log" & check_pid=$!
stop_recorder; step stop "recorder stopped, video pulled"
[[ -s "$video" ]] || { wait "$check_pid" 2> /dev/null; rm -f "$check_log" "$check_log.wrong"; fail "no recording ($platform)"; }
ffmpeg -loglevel error -i "$video" -vf "fps=$fps,scale=600:-2" -q:v 4 "$out/$name-%03d.jpg" 2> /dev/null
n=$(ls "$out/$name-"[0-9]*.jpg 2> /dev/null | wc -l | tr -d ' ')
if [[ "$n" -eq 0 ]]; then
  # A screen that never changed while recording gives a one-frame video (Android's screenrecord writes a frame only when
  # the screen changes; the fps filter drops a lone frame): keep that frame.
  ffmpeg -loglevel error -i "$video" -frames:v 1 -vf "scale=600:-2,format=yuvj420p" -q:v 4 "$out/$name-001.jpg" 2> /dev/null
  n=$(ls "$out/$name-"[0-9]*.jpg 2> /dev/null | wc -l | tr -d ' ')
  [[ "$n" -gt 0 ]] && echo "rec: the screen did not change while recording: the video holds one frame" >&2
fi
[[ "$n" -gt 0 ]] || fail "ffmpeg cut no frames from $video"
step frames "$n frames at $fps/s"
magick montage "$out/$name-"[0-9]*.jpg -tile 10x -geometry 150x+2+2 -background '#888' "$out/$name-sheet.jpg"
step sheet "$out/$name-sheet.jpg"
wait "$check_pid" 2> /dev/null; [[ -n "$checking" ]] && step check "$checking (joined)"
cat "$check_log" >&2; rm -f "$check_log"
wrong="$(cat "$check_log.wrong" 2> /dev/null || echo 0)"; rm -f "$check_log.wrong"
if [[ "$wrong" == 1 ]]; then
  rm -f "$out/$name-"[0-9]*.jpg "$out/$name-sheet.jpg"; mv "$video" "$out/$name.WRONG-SCREEN.mp4"
  echo "rec: WRONG SCREEN: \"$checking\" not visible at the end ($platform $look $name); recording kept as $name.WRONG-SCREEN.mp4, no frames kept" >&2
  exit 3
fi
echo "rec: total $(elapsed "$t_start" "$(now)")s"
first="$(ls "$out/$name-"[0-9]*.jpg | head -1)"; last="$(ls "$out/$name-"[0-9]*.jpg | tail -1)"
echo "first: $first"; echo "last:  $last"; echo "sheet: $out/$name-sheet.jpg"; echo "video: $video"
[[ $stop_driver == 1 && $platform == ios ]] && "$here/ios-driver.sh" stop > /dev/null
exit 0
