# MailOS for Android

This native Android app opens an existing MailOS server in a first-party WebView. It does not bundle the server or a demo mailbox: email data, login, calendar, and files remain on the MailOS instance the user connects.

## Launch behavior

- First launch asks for the MailOS server address once.
- Later launches go directly to `/inbox`; MailOS redirects to sign-in when needed.
- The address is stored in private app preferences. Press Back at the inbox to open the native actions for reloading, changing servers, or closing the app.
- The native app bar is hidden so the inbox fills the screen. Your teal paper-plane image is used for the launcher and first-run icon.
- New-mail notifications show the sender, subject and a preview, grouped together, with **Reply** (type the reply right in the notification), **Mark as read** and **Delete**. The reply goes to the sender in the same conversation, with your signature. Back goes from an email to its folder and from other screens to the inbox before it offers to exit; leaving keeps MailOS in the background so it reopens instantly.
- On Android 13 and later, MailOS asks for notification permission after sign-in and creates a private, sound-and-vibration “New mail” channel. Users can change it from the app’s system notification settings.
- Same-server navigation stays in the app. External HTTPS links, `mailto:`, and `tel:` links open in their matching Android apps.
- File attachments use Android's system file picker.
- **Updates**: the app reads `apps.json` on the MailOS website (at most every 6 hours, when opened). A newer `versionCode` offers **Update**; below `minimumVersionCode` the update is required before the mailbox opens. The APK downloads inside the app and Android's installer replaces the app. It must be signed with the same upload key, so Android keeps the app's data and the person stays signed in. The first time, Android asks to allow MailOS to install updates.

Use an HTTPS URL for MailOS servers. The Android app rejects plain HTTP. With Firebase Cloud Messaging configured, new-mail alerts arrive through Android's native push service while the app is closed, and tapping an alert opens that email. A 15-minute background check remains as a fallback when FCM is not active. Browser push and passkeys depend on Android WebView support; for those capabilities, install the MailOS PWA from Chrome on the same device.

## Firebase Cloud Messaging

The app's Firebase Android app must use package ID `com.fourteen.mailos`. Add the downloaded `google-services.json` at `app/google-services.json`; it is intentionally git-ignored. The Firebase project needs Cloud Messaging enabled. On the server side, grant the service account the Firebase Cloud Messaging API Admin role and store its JSON as the Cloudflare Worker secret `FCM_SERVICE_ACCOUNT_JSON`. Keep that private key out of source control and chat. Once both Firebase config pieces are in place, rebuild and install the app so it can register its FCM token after sign-in.

## Build a debug APK

Install Android Studio with Android SDK Platform 36 and JDK 17. From this folder run:

```powershell
.\gradlew.bat assembleDebug
```

The installable APK is written to `app/build/outputs/apk/debug/app-debug.apk`. To install it over USB debugging:

```powershell
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Debug APKs are for testing and sideloading. A Play Store release needs a release signing key and a signed bundle/APK.

## Download the built APK

**[Download MailOS for Android 1.0.15](https://github.com/14technologies/mailos/releases/download/apps-v1.0.0/MailOS-Android.apk)**, part of the [MailOS apps release](https://github.com/14technologies/mailos/releases/tag/apps-v1.0.0) together with Windows, macOS, Linux and iPhone; checksums are in its `SHA256SUMS.txt`. Since 1.0.12 the APK is signed with the MailOS upload key (`CN=MailOS Upload Key, O=14 Technologies`); phones with an older debug-signed build must uninstall it first. It installs by sideloading; it is not a Google Play release. The files in `releases/` are old debug builds kept for reference.

## Google Play preparation

Google Play accepts Android App Bundles (`.aab`) for new app submissions. The project targets API 36, the current submission requirement. Release signing, store listing assets, and Play Console declarations are documented in [PLAY-STORE.md](PLAY-STORE.md). Do not upload the debug APK as a store release. When `upload-key.properties` and its keystore are present, `.\gradlew.bat bundleRelease` creates a signed AAB under `app/build/outputs/bundle/release/`.
