# Blake Global Android App

This folder keeps the Android app setup files separate from the live website files.

## Files
- `package.json` — Capacitor dependencies and build scripts.
- `capacitor.config.json` — Android app identity and website URL.
- `www/index.html` — fallback page.
- `build-android-apk.yml` — reference copy of the GitHub Actions build workflow.

## APK download
The generated APK is published as a GitHub Actions artifact named `blake-global-debug-apk`:
https://github.com/Imakula/blake-global-website/actions/runs/48245835126

Download the artifact ZIP and extract `app-debug.apk`.

Note: The APK binary is stored as a GitHub Actions artifact (not committed into this folder). The live website source files are not copied or changed by this Android setup folder.
