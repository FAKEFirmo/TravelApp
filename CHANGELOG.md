# Changelog

## How versions work

- **Minor (0.2 → 0.3):** new features.
- **Patch (0.2.0 → 0.2.1):** fixes only.
- **1.0:** when the app feels complete. After that, a major version means old trips or backups need converting, and its entry says how.
- **The rule:** the version lives in `package.json` (the apps and the Settings window read it from there), in `package-lock.json`, `src-tauri/Cargo.toml` and `Cargo.lock`, and as an entry here. Change them together: `npm test` fails when they differ.
- **Entries** say what changed for the person using the app, newest first.

## 0.3.1 · 2026-12-30

- **Widget:** the tinted and clear icon styles, and the faded look on the Mac desktop while a window is in front, now show a see-through globe instead of a white square. Visited countries take the tint.
- **Sea depth** is off by default; switch it on in Settings.

## 0.3.0 · 2026-12-30

Make it yours: new choices in Settings, remembered on each device. What you had before is the default.

- **Globe colours:** Night, Ink, Forest or Dusk. Sea depth is tinted to match.
- **Highlight colour:** gold, rose, mint or sky, for visited countries, buttons and the selected trip.
- **Slow rotation** and **place names** can be switched off.
- **Distances** in kilometres or miles, everywhere in the app. The widgets still use kilometres and the original colours.

## 0.2.0 · 2026-12-30

- **Sea depth:** the sea gets darker with depth, with ridges and trenches. A switch in Settings, on by default, computers only for now.
- **iPad layout:** held upright, the panel becomes a strip of trip cards at the bottom; sideways it stays on the left.
- **Travel globe widget on iPad and iPhone.** `npm run ipad` signs the app and installs it from a Mac.
- **Version number** at the bottom of Settings.

## 0.1.0 · 2026-10-06 to 2026-11-26

The first version, built up without numbered releases.

- **Trips on a 3D globe:** flights, trains, buses, cars and ferries as lines, with activities and photos at each stop. Everything stays on the device.
- **Terrain relief:** mountains and valleys in 3D, with a switch in Settings.
- **Place search** over 226,000 towns and airports, in other languages too.
- **Legs** sort by date; drag to reorder those on the same day.
- **Travel stats** by year and country.
- **Backup:** export and import from a hidden pull on the trip list, or ⌘B.
- **Mac desktop widget,** and builds for macOS, Windows, Android, iPhone and the web.
