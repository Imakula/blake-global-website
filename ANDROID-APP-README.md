# Blake Global Android app

This branch contains an isolated Capacitor Android wrapper for the existing Blake Global website.

## Important safety boundary

- The live website remains on the `main` branch.
- Android app setup and builds happen only on `android-app-setup`.
- Do not merge this branch into `main` as part of the APK build.
- The app opens `https://blakegloballtd.com`, so it requires an internet connection and displays the live catalog, prices, stock and admin-managed content from the same website/backend.

## Build APK

GitHub Actions builds a debug APK when this branch is updated or when the workflow is manually run. Open **Actions → Build Blake Global Android APK**, then download the `blake-global-debug-apk` artifact after a successful run.

The first APK is for installation/testing, not a signed Play Store release. Google sign-in, checkout, file uploads, external links and Android back navigation must be tested on real Android devices before release.
