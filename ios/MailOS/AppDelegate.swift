import UIKit
import UserNotifications

/// MailOS for iPhone and iPad. Like the Android app, it opens an existing MailOS server in a
/// full-screen web view: mail, sign-in, calendar and files stay on that server.
@main
final class AppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    var window: UIWindow?
    private var pendingPath: String?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        MailCheck.register()

        let window = UIWindow(frame: UIScreen.main.bounds)
        window.backgroundColor = .systemBackground
        self.window = window
        if let shortcut = launchOptions?[.shortcutItem] as? UIApplicationShortcutItem {
            pendingPath = Self.path(for: shortcut)
        }
        showStart()
        window.makeKeyAndVisible()
        return true
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        MailCheck.schedule()
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        MailCheck.clearBadge()
        UpdateCheck.run(from: window?.rootViewController)
    }

    /// The server screen on first launch, the inbox afterwards.
    func showStart(path: String? = nil) {
        guard let window else { return }
        if let server = Server.current {
            window.rootViewController = WebViewController(server: server, path: path ?? pendingPath ?? "/inbox")
            pendingPath = nil
        } else {
            window.rootViewController = SetupViewController()
        }
    }

    func showSetup() {
        window?.rootViewController = SetupViewController()
    }

    /// Opens a page of the current server, reusing the open web view when there is one.
    func open(path: String) {
        if let web = window?.rootViewController as? WebViewController {
            web.load(path: path)
        } else {
            showStart(path: path)
        }
    }

    // MARK: Home Screen quick actions

    private static func path(for shortcut: UIApplicationShortcutItem) -> String? {
        switch shortcut.type {
        case "compose": return "/compose"
        case "calendar": return "/calendar"
        default: return nil
        }
    }

    func application(_ application: UIApplication, performActionFor shortcutItem: UIApplicationShortcutItem, completionHandler: @escaping (Bool) -> Void) {
        if shortcutItem.type == "server" {
            showSetup()
        } else if let path = Self.path(for: shortcutItem) {
            open(path: path)
        }
        completionHandler(true)
    }

    // MARK: Notifications

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound, .list])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        let path = response.notification.request.content.userInfo["path"] as? String ?? "/inbox"
        open(path: path)
        completionHandler()
    }
}
