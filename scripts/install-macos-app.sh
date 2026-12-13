#!/usr/bin/env bash
set -euo pipefail

APP_DST="/Applications/Vedam LMS.app"
BUNDLE_SRC="target/release/bundle/macos/Vedam LMS.app"
BUNDLE_ID="com.vedam.lms"

extract_cdhash() {
  codesign -dvvv "$1" 2>&1 | sed -n 's/^CDHash=//p' | head -n 1 || true
}

PREV_CDHASH=""
if [ -d "$APP_DST" ]; then
  PREV_CDHASH="$(extract_cdhash "$APP_DST")"
fi

pkill -TERM -x vedam-lms-desktop >/dev/null 2>&1 || true
for _ in $(seq 1 40); do
  pgrep -x vedam-lms-desktop >/dev/null 2>&1 || break
done
if pgrep -x vedam-lms-desktop >/dev/null 2>&1; then
  pkill -KILL -x vedam-lms-desktop >/dev/null 2>&1 || true
fi

npm run desktop:build

rm -rf "$APP_DST"
ditto "$BUNDLE_SRC" "$APP_DST"

if [ -n "${LMS_PROCTOR_DEV_ALLOW_APPS:-}" ]; then
  PLIST="$APP_DST/Contents/Info.plist"
  /usr/libexec/PlistBuddy -c "Delete :LSEnvironment" "$PLIST" >/dev/null 2>&1 || true
  /usr/libexec/PlistBuddy -c "Add :LSEnvironment dict" "$PLIST"
  /usr/libexec/PlistBuddy -c "Add :LSEnvironment:LMS_PROCTOR_DEV_ALLOW_APPS string ${LMS_PROCTOR_DEV_ALLOW_APPS}" "$PLIST"
fi

codesign --force --deep --sign - --identifier "$BUNDLE_ID" "$APP_DST"
NEW_CDHASH="$(extract_cdhash "$APP_DST")"

if [ "${RESET_SCREEN_TCC:-0}" = "1" ] || { [ -n "$PREV_CDHASH" ] && [ "$PREV_CDHASH" != "$NEW_CDHASH" ]; }; then
  tccutil reset ScreenCapture "$BUNDLE_ID" || true
fi

open -a "$APP_DST"
