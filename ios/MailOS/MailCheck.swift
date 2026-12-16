import BackgroundTasks
import UIKit
import UserNotifications
import WebKit

/// New-mail alerts while the app is closed. iOS wakes the app for a background refresh from time to
/// time (it decides how often); the app then asks the server for unread mail with the web view's
/// sign-in cookie and shows a notification for each new email, like the Android app's fallback check.
enum MailCheck {
    static let taskId = "com.fourteen.mailos.mailcheck"
    static let lastSeenKey = "mailcheck.lastSeen"

    static func register() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: taskId, using: nil) { task in
            guard let task = task as? BGAppRefreshTask else { return task.setTaskCompleted(success: false) }
            schedule()
            let work = Task {
                let success = await check()
                task.setTaskCompleted(success: success)
            }
            task.expirationHandler = { work.cancel() }
        }
    }

    static func schedule() {
        let request = BGAppRefreshTaskRequest(identifier: taskId)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        try? BGTaskScheduler.shared.submit(request)
    }

    /// After sign-in: start counting from now, so mail that was already waiting is not announced.
    static func signedInAt(server: URL) {
        if UserDefaults.standard.string(forKey: lastSeenKey) == nil {
            UserDefaults.standard.set(isoNow(), forKey: lastSeenKey)
        }
        schedule()
    }

    static func clearBadge() {
        if #available(iOS 16.0, *) {
            UNUserNotificationCenter.current().setBadgeCount(0) { _ in }
        }
    }

    private static func isoNow() -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: Date())
    }

    @MainActor
    private static func cookies(for server: URL) async -> String {
        let all = await WKWebsiteDataStore.default().httpCookieStore.allCookies()
        return all
            .filter { cookie in
                guard let host = server.host else { return false }
                let domain = cookie.domain.hasPrefix(".") ? String(cookie.domain.dropFirst()) : cookie.domain
                return host == domain || host.hasSuffix("." + domain)
            }
            .map { "\($0.name)=\($0.value)" }
            .joined(separator: "; ")
    }

    static func check() async -> Bool {
        guard let server = Server.current, let lastSeen = UserDefaults.standard.string(forKey: lastSeenKey) else { return true }
        let cookie = await cookies(for: server)
        guard !cookie.isEmpty else { return true }

        var parts = URLComponents(url: server.appendingPathComponent("api/messages"), resolvingAgainstBaseURL: false)!
        parts.queryItems = [
            URLQueryItem(name: "direction", value: "inbound"),
            URLQueryItem(name: "status", value: "received"),
            URLQueryItem(name: "read", value: "unread"),
            URLQueryItem(name: "limit", value: "20"),
        ]
        var request = URLRequest(url: parts.url!)
        request.setValue(cookie, forHTTPHeaderField: "Cookie")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.timeoutInterval = 20

        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let messages = json["messages"] as? [[String: Any]] else { return false }

        let fresh = messages.filter { ($0["createdAt"] as? String ?? "") > lastSeen }
        if let newest = fresh.compactMap({ $0["createdAt"] as? String }).max() {
            UserDefaults.standard.set(newest, forKey: lastSeenKey)
        }
        let center = UNUserNotificationCenter.current()
        for message in fresh {
            let id = message["id"] as? String ?? UUID().uuidString
            let content = UNMutableNotificationContent()
            content.title = [message["fromContactName"], message["fromAddr"]].compactMap { $0 as? String }.first { !$0.isEmpty } ?? "New email"
            content.subtitle = (message["subject"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "(no subject)"
            content.body = message["snippet"] as? String ?? ""
            content.sound = .default
            content.threadIdentifier = "mail"
            content.userInfo = ["path": "/inbox/\(id)"]
            try? await center.add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
        }
        if #available(iOS 16.0, *) {
            try? await center.setBadgeCount(messages.count)
        }
        return true
    }
}
