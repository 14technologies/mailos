import Foundation

/// The MailOS server address, kept in the app's own settings.
enum Server {
    static let defaultAddress = "mail.14technologies.com"
    private static let key = "server"

    /// The saved server, for example `https://mail.example.com`. A `-server <address>` launch argument also sets it.
    static var current: URL? {
        guard let text = UserDefaults.standard.string(forKey: key) else { return nil }
        return try? normalize(text)
    }

    static func save(_ url: URL) {
        UserDefaults.standard.set(url.absoluteString, forKey: key)
        UserDefaults.standard.removeObject(forKey: MailCheck.lastSeenKey)
    }

    enum Problem: LocalizedError {
        case empty, invalid, insecure, notMailOS, unreachable

        var errorDescription: String? {
            switch self {
            case .empty: return "Enter your MailOS address."
            case .invalid: return "That does not look like a web address."
            case .insecure: return "Use an https:// address."
            case .notMailOS: return "No MailOS server answered at that address."
            case .unreachable: return "Could not reach that address. Check it and your internet connection."
            }
        }
    }

    /// "mail.example.com" or a full link → "https://mail.example.com".
    static func normalize(_ input: String) throws -> URL {
        var text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { throw Problem.empty }
        if !text.contains("://") { text = "https://" + text }
        guard var parts = URLComponents(string: text), let host = parts.host, !host.isEmpty else { throw Problem.invalid }
        guard parts.scheme?.lowercased() == "https" else { throw Problem.insecure }
        parts.scheme = "https"
        parts.path = ""
        parts.query = nil
        parts.fragment = nil
        parts.user = nil
        parts.password = nil
        guard let url = parts.url else { throw Problem.invalid }
        return url
    }

    /// Every MailOS server publishes a web app manifest; use it to check the address.
    static func check(_ url: URL) async throws {
        var request = URLRequest(url: url.appendingPathComponent("manifest.webmanifest"))
        request.setValue("application/manifest+json, application/json", forHTTPHeaderField: "Accept")
        request.timeoutInterval = 20
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await URLSession.shared.data(for: request)
        } catch {
            throw Problem.unreachable
        }
        guard (response as? HTTPURLResponse)?.statusCode == 200,
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              json["start_url"] != nil else { throw Problem.notMailOS }
    }
}
