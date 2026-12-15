import UIKit

/// Announces new versions of the iPhone app from apps.json on the MailOS website. MailOS's own
/// features arrive without an update, because the app shows the live server. Below "minimum" the
/// update is required. Installing a new version keeps the app's data, so people stay signed in.
enum UpdateCheck {
    static let manifestURL = URL(string: "https://14technologies.github.io/mailos/apps.json")!
    private static let lastCheckKey = "updates.lastCheck"
    private static let snoozedKey = "updates.snoozed"
    private static var showing = false

    private static func parts(_ version: String) -> [Int] {
        version.split(separator: ".").map { Int($0) ?? 0 } + [0, 0, 0]
    }

    static func isNewer(_ a: String, than b: String) -> Bool {
        let (x, y) = (parts(a), parts(b))
        for i in 0..<3 where x[i] != y[i] { return x[i] > y[i] }
        return false
    }

    /// At most every 6 hours.
    static func run(from presenter: UIViewController?) {
        let defaults = UserDefaults.standard
        let now = Date().timeIntervalSince1970
        guard !showing, now - defaults.double(forKey: lastCheckKey) > 6 * 3600 else { return }
        defaults.set(now, forKey: lastCheckKey)
        Task { @MainActor in
            var request = URLRequest(url: manifestURL)
            request.cachePolicy = .reloadIgnoringLocalCacheData
            guard let (data, _) = try? await URLSession.shared.data(for: request),
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let ios = json["ios"] as? [String: Any],
                  let latest = ios["version"] as? String else { return }
            let current = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
            let minimum = ios["minimum"] as? String ?? "0"
            let required = isNewer(minimum, than: current)
            guard required || isNewer(latest, than: current) else { return }
            if !required && defaults.string(forKey: snoozedKey) == latest { return }
            let link = URL(string: ios["url"] as? String ?? "") ?? URL(string: "https://14technologies.github.io/mailos/#apps")!
            let notes = (ios["notes"] as? String).flatMap { $0.isEmpty ? nil : "\n\n" + $0 } ?? ""
            let alert = UIAlertController(
                title: required ? "Update MailOS to continue" : "MailOS \(latest) is available",
                message: (required ? "This version of MailOS is too old to keep working." : "A new version of the MailOS app is ready.") + " You stay signed in." + notes,
                preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Update", style: .default) { _ in
                showing = false
                UIApplication.shared.open(link)
            })
            if !required {
                alert.addAction(UIAlertAction(title: "Later", style: .cancel) { _ in
                    showing = false
                    defaults.set(latest, forKey: snoozedKey)
                })
            } else {
                // Ask again next time the app opens.
                defaults.set(0, forKey: lastCheckKey)
            }
            showing = true
            var top = presenter
            while let next = top?.presentedViewController { top = next }
            top?.present(alert, animated: true)
        }
    }
}
