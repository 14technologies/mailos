import SafariServices
import UIKit
import UserNotifications
import WebKit

/// The MailOS server in a full-screen web view. Same-server pages stay in the app; other links open
/// in Safari, Mail or Phone. Files from downloads open in the share sheet.
final class WebViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private let server: URL
    private let startPath: String
    private var webView: WKWebView!
    private let offline = UIStackView()
    private var lastFailedURL: URL?
    private var downloads: [WKDownload: URL] = [:]

    init(server: URL, path: String) {
        self.server = server
        self.startPath = path
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true
        config.applicationNameForUserAgent = "MailOSiOS/\(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1")"
        config.defaultWebpagePreferences.preferredContentMode = .mobile

        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.allowsLinkPreview = false
        webView.isOpaque = false
        webView.backgroundColor = .systemBackground
        webView.scrollView.contentInsetAdjustmentBehavior = .automatic
        if #available(iOS 16.4, *) { webView.isInspectable = true }

        let refresh = UIRefreshControl()
        refresh.addTarget(self, action: #selector(reload(_:)), for: .valueChanged)
        webView.scrollView.refreshControl = refresh

        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
        themeObservation = webView.observe(\.themeColor, options: [.new]) { [weak self] _, _ in self?.matchPageColor() }
        buildOfflineView()
        load(path: startPath)
    }

    func load(path: String) {
        guard isViewLoaded, let url = URL(string: path, relativeTo: server)?.absoluteURL else { return }
        offline.isHidden = true
        webView.load(URLRequest(url: url))
    }

    @objc private func reload(_ sender: UIRefreshControl) {
        if webView.url == nil, let failed = lastFailedURL {
            webView.load(URLRequest(url: failed))
        } else {
            webView.reload()
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { sender.endRefreshing() }
    }

    private func isSameServer(_ url: URL?) -> Bool {
        guard let url else { return false }
        return url.scheme == server.scheme && url.host == server.host && url.port == server.port
    }

    private func openOutside(_ url: URL) {
        switch url.scheme?.lowercased() {
        case "http", "https":
            present(SFSafariViewController(url: url), animated: true)
        case "mailto", "tel", "sms", "facetime", "maps":
            UIApplication.shared.open(url)
        default:
            break
        }
    }

    // MARK: Navigation

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, preferences: WKWebpagePreferences, decisionHandler: @escaping (WKNavigationActionPolicy, WKWebpagePreferences) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel, preferences) }
        if action.shouldPerformDownload { return decisionHandler(.download, preferences) }
        let scheme = url.scheme?.lowercased() ?? ""
        if isSameServer(url) || scheme == "about" || scheme == "blob" || scheme == "data" {
            return decisionHandler(.allow, preferences)
        }
        // Sign-in redirects to another site load in place; a link the person taps opens outside.
        if action.navigationType == .other && action.targetFrame?.isMainFrame == true && (scheme == "https") {
            return decisionHandler(.allow, preferences)
        }
        if action.targetFrame?.isMainFrame == false && scheme == "https" {
            return decisionHandler(.allow, preferences)
        }
        decisionHandler(.cancel, preferences)
        openOutside(url)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let disposition = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition") ?? ""
        if !response.canShowMIMEType || disposition.lowercased().hasPrefix("attachment") {
            decisionHandler(.download)
        } else {
            decisionHandler(.allow)
        }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        offline.isHidden = true
        matchPageColor()
        guard isSameServer(webView.url) else { return }
        // Ask for notifications only once someone is signed in (the inbox can redirect to sign-in after loading).
        webView.callAsyncJavaScript("const r = await fetch('/api/auth/me', { credentials: 'include' }); return r.ok;", arguments: [:], in: nil, in: .page) { [weak self] result in
            guard let self, case .success(let value) = result, (value as? Bool) == true || (value as? NSNumber)?.boolValue == true else { return }
            MailCheck.signedInAt(server: self.server)
            self.askForNotifications()
        }
    }

    // MARK: Status bar colour follows the page

    private var themeObservation: NSKeyValueObservation?
    private var statusBarStyle: UIStatusBarStyle = .default
    override var preferredStatusBarStyle: UIStatusBarStyle { statusBarStyle }

    private func matchPageColor() {
        let color = webView.themeColor ?? webView.underPageBackgroundColor ?? .systemBackground
        view.backgroundColor = color
        var white: CGFloat = 1
        color.resolvedColor(with: traitCollection).getWhite(&white, alpha: nil)
        statusBarStyle = white < 0.5 ? .lightContent : .darkContent
        setNeedsStatusBarAppearanceUpdate()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        showOffline(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        showOffline(error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    private func showOffline(_ error: Error) {
        let code = (error as NSError).code
        if code == NSURLErrorCancelled || code == 102 /* frame load interrupted by a download */ { return }
        lastFailedURL = (error as NSError).userInfo[NSURLErrorFailingURLErrorKey] as? URL ?? webView.url
        offline.isHidden = false
    }

    // MARK: Pop-ups and dialogs

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url {
            if isSameServer(url) { webView.load(action.request) } else { openOutside(url) }
        }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        alert.addTextField { $0.text = defaultText }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(alert.textFields?.first?.text) })
        present(alert, animated: true)
    }

    // Camera and microphone for the server's own pages only.
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(origin.host == server.host ? .prompt : .deny)
    }

    // MARK: Downloads

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let destination = folder.appendingPathComponent(suggestedFilename.isEmpty ? "download" : suggestedFilename)
        downloads[download] = destination
        completionHandler(destination)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let file = downloads.removeValue(forKey: download) else { return }
        let share = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        share.popoverPresentationController?.sourceView = view
        share.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
        present(share, animated: true)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloads.removeValue(forKey: download)
    }

    // MARK: Notifications

    private func askForNotifications() {
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { settings in
            guard settings.authorizationStatus == .notDetermined else { return }
            center.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
        }
    }

    // MARK: Offline view

    private func buildOfflineView() {
        let title = UILabel()
        title.text = "Can't reach MailOS"
        title.font = .systemFont(ofSize: 20, weight: .semibold)
        title.textAlignment = .center
        let body = UILabel()
        body.text = "Check your internet connection and try again."
        body.textColor = .secondaryLabel
        body.numberOfLines = 0
        body.textAlignment = .center

        var retryConfig = UIButton.Configuration.filled()
        retryConfig.title = "Try again"
        retryConfig.baseBackgroundColor = .label
        retryConfig.baseForegroundColor = .systemBackground
        retryConfig.cornerStyle = .large
        let retry = UIButton(configuration: retryConfig, primaryAction: UIAction { [weak self] _ in
            guard let self else { return }
            self.offline.isHidden = true
            self.webView.load(URLRequest(url: self.lastFailedURL ?? self.server.appendingPathComponent("inbox")))
        })
        var changeConfig = UIButton.Configuration.plain()
        changeConfig.title = "Change server"
        let change = UIButton(configuration: changeConfig, primaryAction: UIAction { _ in
            (UIApplication.shared.delegate as? AppDelegate)?.showSetup()
        })

        [title, body, retry, change].forEach(offline.addArrangedSubview)
        offline.axis = .vertical
        offline.spacing = 12
        offline.isHidden = true
        offline.backgroundColor = .systemBackground
        offline.isLayoutMarginsRelativeArrangement = true
        offline.layoutMargins = UIEdgeInsets(top: 24, left: 32, bottom: 24, right: 32)
        offline.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(offline)
        NSLayoutConstraint.activate([
            offline.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            offline.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            offline.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
    }
}
