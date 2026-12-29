#!/usr/bin/env bash
# Installs Little Prince with its widget on the iPad (or iPhone) plugged into this Mac. The app itself was built on
# GitHub; this only builds the widget, signs both with your Apple Development certificate and installs them.
# Run: npm run ipad                      (downloads the app from the latest finished build of main)
#  or: npm run ipad -- "path/to/App.app"
set -euo pipefail
APP_IN="${1:+$(cd "$1" && pwd)}"
cd "$(dirname "$0")/.."
ID="${LP_BUNDLE_ID:-com.littleprince.app}"   # Apple says the ID is taken? Run with LP_BUNDLE_ID=com.yourname.littleprince
GROUP="group.$ID"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
plist() { /usr/libexec/PlistBuddy -c "$1" "$2"; }

# 1. The device, and your certificate and team
xcrun devicectl list devices --json-output "$TMP/devices.json" >/dev/null
UDID=$(node -e '
  const all = JSON.parse(require("fs").readFileSync(process.argv[1])).result.devices;
  const d = all.find(d => d.hardwareProperties?.reality === "physical" && ["iPad", "iPhone"].includes(d.hardwareProperties.deviceType)
    && d.connectionProperties?.tunnelState !== "unavailable");
  if (d) console.log(d.hardwareProperties.udid);' "$TMP/devices.json")
[ -n "$UDID" ] || { echo "No iPad found. Plug it in, unlock it and tap Trust, then run this again."; exit 1; }
IDENTITY=$(security find-identity -v -p codesigning | awk '/Apple Development/ { print $2; exit }')
[ -n "$IDENTITY" ] || { echo "No Apple Development certificate. Xcode → Settings → Accounts → add your Apple ID → Manage Certificates → +"; exit 1; }
TEAM=$(security find-certificate -Z -a -c "Apple Development" -p | openssl x509 -noout -subject | sed -n 's/.*OU=\([A-Z0-9]*\).*/\1/p' | head -1)

# 2. The app
if [ -z "$APP_IN" ]; then
  RUN=$(gh run list -R FAKEFirmo/TravelApp -w Build -b main -s success -L 1 --json databaseId -q '.[0].databaseId')
  echo "Downloading the app from build $RUN…"
  gh run download "$RUN" -R FAKEFirmo/TravelApp -n little-prince-ios-device -D "$TMP/zip"
  ditto -x -k "$TMP/zip/little-prince-ios-device.zip" "$TMP/in"
  APP_IN=$(find "$TMP/in" -maxdepth 1 -name "*.app" | head -1)
fi
APP="$TMP/Little Prince.app"
cp -R "$APP_IN" "$APP"
SHORT=$(plist "Print :CFBundleShortVersionString" "$APP/Info.plist"); BUILD=$(date +%s)   # new number: refreshes the widget

# 3. The widget. Building the same target again under the app's own ID makes Xcode create the app's profile too.
node --experimental-strip-types --no-warnings widget/world.mjs > widget/world.json
sed "s/__GROUP__/$GROUP/" widget/app.entitlements > "$TMP/group.entitlements"
build() { # bundle ID, output folder → prints the .appex path
  xcodebuild -quiet -project widget/LittlePrinceWidget.xcodeproj -scheme LittlePrinceWidget -configuration Release \
    -destination "id=$UDID" -derivedDataPath "$2" -allowProvisioningUpdates -allowProvisioningDeviceRegistration \
    DEVELOPMENT_TEAM="$TEAM" CODE_SIGN_ENTITLEMENTS="$TMP/group.entitlements" LP_APP_GROUP="$GROUP" PRODUCT_BUNDLE_IDENTIFIER="$1" \
    MARKETING_VERSION="$SHORT" CURRENT_PROJECT_VERSION="$BUILD" build >&2
  echo "$2/Build/Products/Release-iphoneos/LittlePrinceWidget.appex"
}
echo "Building the widget and asking Apple for the profiles…"
WIDGET=$(build "$ID.widget" "$TMP/widget")
PROFILE=$(build "$ID" "$TMP/profile")

# 4. Put it together and sign, inside out (the widget keeps Xcode's own signature)
plist "Set :CFBundleIdentifier $ID" "$APP/Info.plist"
plist "Set :CFBundleVersion $BUILD" "$APP/Info.plist"
plist "Delete :LPAppGroup" "$APP/Info.plist" 2>/dev/null || true
plist "Add :LPAppGroup string $GROUP" "$APP/Info.plist"
mkdir -p "$APP/PlugIns" && cp -R "$WIDGET" "$APP/PlugIns/"
cp "$PROFILE/embedded.mobileprovision" "$APP/"
codesign -d --entitlements "$TMP/app.entitlements" --xml "$PROFILE" 2>/dev/null
for lib in "$APP"/Frameworks/*; do [ ! -e "$lib" ] || codesign --force --sign "$IDENTITY" "$lib"; done
codesign --force --sign "$IDENTITY" --entitlements "$TMP/app.entitlements" --generate-entitlement-der "$APP"
codesign --verify --deep --strict "$APP"

# 5. Install (an existing copy is updated, your trips stay)
xcrun devicectl device install app --device "$UDID" "$APP"
echo "Done. First time only, on the iPad: Settings → General → VPN & Device Management → trust your Apple ID."
echo "Open the app once, then long-press the Home Screen → Edit → Add Widget → \"Little Prince\"."
