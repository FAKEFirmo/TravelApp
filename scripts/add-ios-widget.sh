#!/usr/bin/env bash
# Adds the "Travel globe" widget to an iOS *simulator* build of Little Prince (iPhone and iPad). Needs only Xcode.
# Run: bash scripts/add-ios-widget.sh "path/to/Little Prince.app"
# For a real iPad or iPhone use scripts/install-ipad.sh.
set -euo pipefail
[ -f "${1:-}/Info.plist" ] || { echo "Usage: $0 path/to/App.app (simulator build)"; exit 1; }
APP="$(cd "$1" && pwd)"
cd "$(dirname "$0")/.."
GROUP="group.com.littleprince.app"   # same as in .github/workflows/build.yml

node --experimental-strip-types --no-warnings widget/world.mjs > widget/world.json
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
# Xcode must do the widget's signing: the simulator only honours an App Group linked into the binary, not one added
# later with codesign. The app needs it too, in its own Xcode entitlements (see .github/workflows/build.yml).
sed "s/__GROUP__/$GROUP/" widget/app.entitlements > "$TMP/group.entitlements"
# The widget's versions must match the app's; Xcode's working files stay out of the project folder
version() { /usr/libexec/PlistBuddy -c "Print :$1" "$APP/Info.plist"; }
xcodebuild -quiet -project widget/LittlePrinceWidget.xcodeproj -target LittlePrinceWidget -configuration Release \
  -sdk iphonesimulator ARCHS=arm64 CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY=- CODE_SIGN_ENTITLEMENTS="$TMP/group.entitlements" LP_APP_GROUP="$GROUP" \
  MARKETING_VERSION="$(version CFBundleShortVersionString)" CURRENT_PROJECT_VERSION="$(version CFBundleVersion)" \
  SYMROOT="$TMP/build" OBJROOT="$TMP/obj" build

# Embed, tell the app which folder to share, then re-seal it
/usr/libexec/PlistBuddy -c "Delete :LPAppGroup" "$APP/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :LPAppGroup string $GROUP" "$APP/Info.plist"
APPEX="$APP/PlugIns/LittlePrinceWidget.appex"
mkdir -p "$APP/PlugIns" && rm -rf "$APPEX"
cp -R "$TMP/build/Release-iphonesimulator/LittlePrinceWidget.appex" "$APPEX"
codesign --force --sign - --entitlements "$TMP/group.entitlements" "$APP"
codesign --verify --deep --strict "$APP"
echo "Widget added to $APP"
