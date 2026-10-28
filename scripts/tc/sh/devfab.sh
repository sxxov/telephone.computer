#!/usr/bin/env bash
# devfab.sh <android|ios> <hide|show|status>
#
# The development build's floating tools button (expo-dev-menu's "floating action button"), which sits over every
# capture. The dev menu keeps the setting in the app's own preferences and reads it when the app starts, so a change
# shows from the app's next start: kit-shots.sh restarts the app at the start of every pass; shot.sh alone captures
# whatever is running. Android: the dev build is debuggable, so its preferences file is written with run-as
# (`showFab` in expo.modules.devmenu.sharedpreferences.xml). iOS: the app's defaults
# (EXDevMenuShowFloatingActionButton). The dev menu itself stays reachable (shake, or `adb shell input keyevent 82`).
# Prints "changed" when it changed the setting, "unchanged" when it was already so; `status` prints shown or hidden.
# Env (set by bun tc): TC_ANDROID_SERIAL, TC_IOS_UDID, TC_APP.
set -euo pipefail
platform="${1:-}"; action="${2:-}"
[[ "$platform" == android || "$platform" == ios ]] && [[ "$action" == hide || "$action" == show || "$action" == status ]] || {
  sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//' >&2; exit 2; }
app="${TC_APP:?}"
serial="${TC_ANDROID_SERIAL:?devfab.sh: run it through bun tc}"
udid="${TC_IOS_UDID:?}"
want=true; [[ "$action" == hide ]] && want=false

if [[ "$platform" == android ]]; then
  file=shared_prefs/expo.modules.devmenu.sharedpreferences.xml
  current="$(adb -s "$serial" shell "run-as $app cat $file 2> /dev/null" | tr -d '\r' || true)"
  shown=true
  [[ "$current" == *'name="showFab" value="false"'* ]] && shown=false
  if [[ "$action" == status ]]; then [[ "$shown" == true ]] && echo shown || echo hidden; exit 0; fi
  if [[ "$shown" == "$want" ]]; then echo unchanged; exit 0; fi
  if [[ -z "$current" ]]; then
    next="$(printf "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n    <boolean name=\"showFab\" value=\"%s\" />\n</map>" "$want")"
  elif [[ "$current" == *'name="showFab"'* ]]; then
    next="$(printf '%s\n' "$current" | perl -pe 's/name="showFab" value="\w+"/name="showFab" value="'"$want"'"/')"
  else
    next="$(printf '%s\n' "$current" | perl -pe 's|<map>|<map>\n    <boolean name="showFab" value="'"$want"'" />|')"
  fi
  printf '%s\n' "$next" | adb -s "$serial" shell "run-as $app sh -c 'cat > $file'"
  echo changed
else
  current="$(xcrun simctl spawn "$udid" defaults read "$app" EXDevMenuShowFloatingActionButton 2> /dev/null || echo 1)"
  shown=true; [[ "$current" == 0 ]] && shown=false
  if [[ "$action" == status ]]; then [[ "$shown" == true ]] && echo shown || echo hidden; exit 0; fi
  if [[ "$shown" == "$want" ]]; then echo unchanged; exit 0; fi
  xcrun simctl spawn "$udid" defaults write "$app" EXDevMenuShowFloatingActionButton -bool "$([[ $want == true ]] && echo YES || echo NO)"
  echo changed
fi
