MailOS apps for every device. Each app opens your own MailOS server: enter your MailOS address once (for example `mail.yourcompany.com`) and sign in.

| Device | File |
|---|---|
| **Windows 10 and 11** | `MailOS-Windows-x64-Setup.exe` · ARM PCs: `MailOS-Windows-arm64-Setup.exe` · no install: `MailOS-Windows-Portable.exe` |
| **Mac** (macOS 12+, Apple silicon and Intel) | `MailOS-macOS.dmg` (or `.zip`) |
| **Linux** | AppImage (any distribution), `.deb` (Ubuntu, Debian), `.rpm` (Fedora), x64 and arm64 |
| **Android 8+** | `MailOS-Android.apk` (version 1.0.13) |
| **iPhone and iPad** | Open your MailOS address in Safari → Share → **Add to Home Screen** (push notifications on iOS 16.4+). Developers: `MailOS-iPhone-unsigned.ipa` for sideloading. |

**New in the desktop apps (1.0.0):** stays near the clock (menu bar on Mac) when you close the window so new mail still arrives as a notification; unread count on the tray, Dock and taskbar; New email, Calendar and Drive from the tray; start at sign-in; links open in your browser; Ctrl/⌘+N for a new email; update notices.

**First launch:** the apps are not code-signed yet. On Windows choose **More info → Run anyway**; on a Mac right-click MailOS → **Open** the first time; for the AppImage run `chmod +x` on the file.

Check a download with `SHA256SUMS.txt`. All apps are free and open source (AGPL-3.0).
