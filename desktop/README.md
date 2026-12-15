# MailOS for Windows, macOS and Linux

One Electron app for all three. Like the Android app, it opens an existing MailOS server in its own window: email, sign-in, calendar and files stay on that server.

## What it does

- **First launch** asks for the MailOS address once (filled in with `mail.14technologies.com`) and checks that a MailOS server answers there. HTTPS only, except `localhost` for development.
- **Same-server pages stay in the app**; other links, `mailto:` and `tel:` open in the default browser or app. Pages that open in a new window (print, previews) open in an app window.
- **Keeps running when the window is closed** (tray on Windows and Linux, Dock and menu bar on macOS), so the page's live connection keeps announcing new mail as native notifications. Quit from the tray or app menu.
- **Unread count** on the tray tooltip and menu, the Dock badge (macOS), the launcher badge (Linux, where supported) and a red overlay on the taskbar icon (Windows). It is refreshed every 2 minutes from `/api/messages`.
- **Tray menu**: Open, New email, Calendar, Drive, Start MailOS when I sign in (Windows and macOS), Change server, Check for updates, Quit.
- **Shortcuts**: Ctrl/⌘+N new email, Ctrl/⌘+1 inbox, Ctrl/⌘+2 calendar, Ctrl/⌘+3 Drive, Ctrl/⌘+, settings, Alt+Left/Right (⌘[ / ⌘]) back and forward.
- **Updates** (see `src/updates.js`): the app reads `apps.json` on the MailOS website. Windows (installed) and Linux download a newer version in the background from the feed in `/updates/` and install it on restart; macOS (until it has a Developer ID signature) and the portable Windows app get a notification with the direct download. Below `minimum` the update is required: an update window replaces the mailbox until it is done. The data folder (sign-in, server, settings) is never touched, so people stay signed in. `MAILOS_UPDATES_MANIFEST=<url>` points a test build at another `apps.json`.
- **Offline page** with Try again that retries by itself when the connection returns.
- The window size and position, the server and the "start at sign-in" choice are remembered.
- Permissions are limited to notifications, full screen and the clipboard, for the MailOS server only. Spell check is on.

## Develop

```powershell
cd desktop
npm install
npm start
npm run smoke -- --server=https://mail.example.com --capture=captures
```

`--smoke-test` opens the inbox page hidden, prints a JSON line and exits 0 when the page loads; `--capture=<folder>` also saves pictures of the server page and the first-run window. CI runs it on all three systems.

`npm run icons` rebuilds the icons in `build/` and `src/assets/` from `../public/brand` (needs the main project's `npm install` for `sharp`).

## Build

`npm run dist` builds for the system you are on (`dist:win`, `dist:mac`, `dist:linux`). Windows builds Windows; macOS and Linux need their own machines, so releases are built by `.github/workflows/apps.yml`:

| System | Files |
|---|---|
| Windows | `MailOS-Windows-Setup.exe` (one-click installer, per user, no admin needed; runs on ARM PCs too) and `MailOS-Windows-Portable.exe` |
| macOS | `MailOS-macOS.dmg` and `.zip` (universal: Apple silicon and Intel) |
| Linux | AppImage and `.deb` for x64 and arm64, `.rpm` for x64 |

## Release

1. Raise `version` in `package.json` (and `MARKETING_VERSION` in `../ios/project.yml`).
2. Update `RELEASE_NOTES.md`.
3. Update `../site/apps.json`: the new `version` and download links for each app, and `minimum` only when older versions must stop working. Update the links in `../site/index.html`.
4. Tag and push: `git tag apps-v1.2.3 && git push origin apps-v1.2.3`. The workflow builds every app, checks each one starts against the live server, records build provenance, publishes the release with `SHA256SUMS.txt`, and publishes the website, `apps.json` and the update feed to GitHub Pages. Installed apps pick the update up within 6 hours.
5. Attach the Android APK as `MailOS-Android.apk` (`gh release upload apps-v1.2.3 MailOS-Android.apk`) and add its line to `SHA256SUMS.txt`.

## Signing (removes the install warnings)

The workflow signs automatically once these repository secrets exist: `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` (Windows code-signing certificate, base64 .pfx), `MAC_CSC_LINK` and `MAC_CSC_KEY_PASSWORD` (Developer ID Application certificate, base64 .p12) with `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` for notarization. A signed Mac app also updates itself.

The apps are not code-signed yet, so Windows SmartScreen shows "Windows protected your PC" (More info → Run anyway) and macOS asks you to right-click → Open the first time (the macOS app is ad-hoc signed). Signing needs a Windows code-signing certificate and an Apple Developer ID (Apple Developer Program, USD 99 a year); electron-builder picks them up from `CSC_LINK`/`CSC_KEY_PASSWORD` and `APPLE_ID`/`APPLE_APP_SPECIFIC_PASSWORD`/`APPLE_TEAM_ID` secrets.
