#!/bin/zsh
# Package a signed OpenSkydive.app into a disk image for direct download (the openskydive.bot home page):
# the app beside an Applications link, signed with the app's Developer ID, notarized and stapled.
#
#   app/dmg.sh [--app <path to OpenSkydive.app>] [--out <path.dmg>] [--no-notarize]
#
# Defaults: app/build/OpenSkydive.app and app/build/OpenSkydive-<version>.dmg (version from the app's
# CFBundleShortVersionString). Notarization reads the same credentials as build.sh --notarize: NOTARY_PROFILE,
# or NOTARY_KEY_PATH, NOTARY_KEY_ID and NOTARY_ISSUER_ID. --no-notarize skips it (a local check only; Gatekeeper
# refuses such an image on another Mac).
set -euo pipefail

APP_DIR=${0:A:h}
APP="$APP_DIR/build/OpenSkydive.app"
OUT=""
NOTARIZE=1
while (( $# )); do
  case "$1" in
    --app) APP="${2:A}"; shift ;;
    --out) OUT="${2:A}"; shift ;;
    --no-notarize) NOTARIZE=0 ;;
    *) print -u2 "unknown option $1"; exit 2 ;;
  esac
  shift
done
[[ -d "$APP" ]] || { print -u2 "no app at $APP (app/build.sh first)"; exit 1; }
VERSION=$(/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$APP/Contents/Info.plist")
[[ -n "$OUT" ]] || OUT="$APP_DIR/build/OpenSkydive-$VERSION.dmg"

# 1. The app must already carry a Developer ID signature; the image takes the same identity.
codesign --verify --deep --strict "$APP"
AUTHORITY=$(codesign -dv --verbose=2 "$APP" 2>&1 | sed -n 's/^Authority=\(Developer ID Application.*\)$/\1/p' | head -1)
[[ -n "$AUTHORITY" ]] || { print -u2 "$APP is not signed with a Developer ID (app/build.sh without --adhoc)"; exit 1; }

# 2. Stage the app and an Applications link, then build a compressed read-only image.
STAGE=$(mktemp -d "${TMPDIR:-/tmp}/openskydive-dmg.XXXXXX")
trap 'rm -rf "$STAGE"' EXIT
ditto "$APP" "$STAGE/OpenSkydive.app"
ln -s /Applications "$STAGE/Applications"
rm -f "$OUT"
hdiutil create -quiet -volname "OpenSkydive" -srcfolder "$STAGE" -fs HFS+ -format UDZO -imagekey zlib-level=9 "$OUT"
codesign --force --timestamp --sign "$AUTHORITY" "$OUT"

# 3. Notarize and staple the image itself, so it opens without a network check.
if (( NOTARIZE )); then
  if [[ -n "${NOTARY_PROFILE:-}" ]]; then AUTH=(--keychain-profile "$NOTARY_PROFILE")
  else AUTH=(--key "$NOTARY_KEY_PATH" --key-id "$NOTARY_KEY_ID" --issuer "$NOTARY_ISSUER_ID"); fi
  LOG="${OUT:r}.notarize.log"
  xcrun notarytool submit "$OUT" "${AUTH[@]}" --wait | tee "$LOG"
  grep -q "status: Accepted" "$LOG" || { print -u2 "notarization of the image was not accepted"; exit 1; }
  # A ticket can take a moment to reach the CDN after Accepted (stapler Error 65): retry briefly.
  for i in 1 2 3 4 5 6; do xcrun stapler staple -q "$OUT" && break; (( i == 6 )) && exit 1; sleep 20; done
  spctl --assess --type open --context context:primary-signature -vv "$OUT"
fi
print "built $OUT ($VERSION, signed by $AUTHORITY)"
