# Blake Global Android App

This folder keeps the Android app setup files separate from the live website files.

## Files
- `package.json` — Capacitor and native plugin dependencies.
- `capacitor.config.json` — Android app identity and live website URL.
- `scripts/configure-android.mjs` — adds the Google OAuth deep-link intent filter to the generated Android project.
- `app-debug.apk` — APK file currently kept in this folder (the latest CI build is also published as an Actions artifact).

## Google Sign-In setup
The Android app uses the custom callback URL:

`com.blakeglobal.app://auth/callback`

Add this exact URL in Supabase Dashboard:
**Authentication → URL Configuration → Redirect URLs → Add URL → Save**.

The Google provider's OAuth callback URL remains the existing Supabase callback URL. Do not replace it with the custom app URL.

## Build
The workflow `.github/workflows/build-android-apk.yml` builds a debug APK automatically on pushes to `main`, and can also be started manually from GitHub Actions. It publishes an artifact named `blake-global-google-signin-apk`.

The APK loads the live website at `https://blakegloballtd.com`, so website content and product-price changes appear in the installed app without reinstalling. Native app changes (including this Google Sign-In callback integration) require a newly built APK to be installed.

The live website's normal browser Google Sign-In continues to use its existing HTTPS redirect flow.
