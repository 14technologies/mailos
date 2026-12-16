# MailOS for iPhone and iPad

A native Swift app (UIKit + WKWebView) that opens an existing MailOS server, like the Android app.

## What it does

- **First launch** asks for the MailOS address once and checks that a MailOS server answers there (HTTPS only).
- **Full-screen inbox** with pull to refresh and swipe back/forward. Same-server pages stay in the app; other links open in Safari (in-app), `mailto:` and `tel:` in Mail and Phone.
- **Attachments**: the system file, photo and camera pickers; downloads open in the share sheet (save to Files, AirDrop, …).
- **New-mail notifications while closed** through iOS background refresh: the app asks the server for unread mail with its sign-in cookie and shows a notification per new email (tap opens it) and the unread badge. iOS decides how often this runs, so alerts can be minutes late; real-time push needs Apple Push Notification service, which needs the Apple Developer Program.
- **Home Screen quick actions** (touch and hold the icon): New email, Calendar, Change server.
- Offline screen with Try again and Change server.

## Build

The Xcode project is generated from `project.yml` with [XcodeGen](https://github.com/yonaskolb/XcodeGen):

```sh
brew install xcodegen
cd ios && xcodegen generate && open MailOS.xcodeproj
```

Pick your team under Signing & Capabilities to run it on your own iPhone. `.github/workflows/apps.yml` builds it on every change, runs it in the iPhone simulator against the live server (saving pictures), and builds an unsigned `MailOS-iPhone-unsigned.ipa`.

## Installing

- **Everyone today**: open the MailOS address in Safari → Share → Add to Home Screen. That web app has push notifications on iOS 16.4+.
- **Unsigned IPA**: developers can sign and install it with their own Apple ID using a sideloading tool (AltStore, Sideloadly). Free Apple IDs need re-signing every 7 days.
- **App Store / TestFlight**: needs an Apple Developer Program membership (USD 99 a year). Then set `DEVELOPMENT_TEAM` in `project.yml`, archive in Xcode and upload; the bundle ID is `com.fourteen.mailos`. App Review expects more than a website in a wrapper, so the native notifications, quick actions and share-sheet downloads matter for approval.
