import UIKit
import WebKit

/// Lumen for iOS: a full-screen WKWebView showing https://lumen.cousinsmp.de/app/.
/// Only our own site (plus Discord's login pages) stays in the app; everything else opens externally.
final class WebViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {

    static let host = "lumen.cousinsmp.de"
    static let startURL = URL(string: "https://lumen.cousinsmp.de/app/")!
    private static let background = UIColor(red: 0.063, green: 0.059, blue: 0.094, alpha: 1)

    private var webView: WKWebView!
    /// Destination per running download, so two overlapping downloads never swap files.
    private var downloadFiles: [ObjectIdentifier: URL] = [:]

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Self.background

        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.allowsPictureInPictureMediaPlayback = true
        config.applicationNameForUserAgent = "LumenIOS/1.0"
        // Fullscreen for <video> and the Fullscreen API (iOS 15.4+; skipped on older systems).
        if config.preferences.responds(to: NSSelectorFromString("setElementFullscreenEnabled:")) {
            config.preferences.setValue(true, forKey: "elementFullscreenEnabled")
        }

        webView = WKWebView(frame: .zero, configuration: config)
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.isOpaque = false
        webView.backgroundColor = Self.background
        webView.scrollView.backgroundColor = Self.background
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        view.addSubview(webView)

        // Keep the page clear of notch, home indicator and keyboard.
        let guide = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: guide.topAnchor),
            webView.leadingAnchor.constraint(equalTo: guide.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: guide.trailingAnchor),
            webView.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
        ])

        webView.load(URLRequest(url: Self.startURL))
    }

    // MARK: - Navigation

    /// Pages that stay inside the app: Lumen itself and Discord's login/authorize pages.
    private func isInApp(_ url: URL) -> Bool {
        guard url.scheme == "https", let host = url.host else { return false }
        if host == Self.host { return true }
        if host == "discord.com" || host == "www.discord.com" {
            let p = url.path
            return p.hasPrefix("/oauth2") || p.hasPrefix("/api/oauth2") || p.hasPrefix("/login") || p.hasPrefix("/register")
        }
        return false
    }

    private func openExternal(_ url: URL) {
        guard let scheme = url.scheme?.lowercased(), ["http", "https", "mailto", "tel"].contains(scheme) else { return }
        UIApplication.shared.open(url)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if navigationAction.shouldPerformDownload { decisionHandler(.download); return }
        // Sub-frames and blob:/data:/about: are loaded by the page itself.
        if navigationAction.targetFrame?.isMainFrame == false || ["blob", "data", "about"].contains(url.scheme ?? "") {
            decisionHandler(.allow)
            return
        }
        if isInApp(url) { decisionHandler(.allow); return }
        openExternal(url)
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(navigationResponse.canShowMIMEType ? .allow : .download)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        showOffline(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        showOffline(error)
    }

    private func showOffline(_ error: Error) {
        let code = (error as NSError).code
        // Cancelled loads and "frame load interrupted" (a download took over) are not errors.
        if code == NSURLErrorCancelled || code == 102 { return }
        let html = """
        <!doctype html><html lang="de"><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#100f18;color:#ecebf5;
        font:16px/1.5 -apple-system,sans-serif;text-align:center;padding:24px;box-sizing:border-box}
        p{color:#a3a0b8}a{display:inline-block;margin-top:16px;padding:12px 20px;border-radius:12px;background:#8b5cf6;
        color:#fff;text-decoration:none;font-weight:600}</style></head><body><div>
        <h2>Keine Verbindung</h2><p>Lumen ist gerade nicht erreichbar. Prüfe dein Internet.</p>
        <a href="\(Self.startURL.absoluteString)">Erneut versuchen</a></div></body></html>
        """
        webView.loadHTMLString(html, baseURL: Self.startURL)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        // The page's process was killed (memory): start fresh instead of showing a blank screen.
        webView.load(URLRequest(url: Self.startURL))
    }

    // MARK: - UI delegate: popups, permissions, JS dialogs

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        // window.open / target=_blank: route into this view or to the system browser.
        if let url = navigationAction.request.url {
            if isInApp(url) { webView.load(URLRequest(url: url)) } else { openExternal(url) }
        }
        return nil
    }

    /// Camera/microphone only for our own site.
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(origin.protocol == "https" && origin.host == Self.host ? .grant : .deny)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        presentOnTop(alert) { completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Abbrechen", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        presentOnTop(alert) { completionHandler(false) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        alert.addTextField { $0.text = defaultText }
        alert.addAction(UIAlertAction(title: "Abbrechen", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak alert] _ in completionHandler(alert?.textFields?.first?.text) })
        presentOnTop(alert) { completionHandler(nil) }
    }

    /// Presents above whatever is already showing (a share sheet, another alert). If nothing can be
    /// presented, `fallback` answers the page so its alert()/confirm()/prompt() never hangs.
    private func presentOnTop(_ controller: UIViewController, fallback: (() -> Void)? = nil) {
        var top: UIViewController = self
        while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
        guard view.window != nil, !top.isBeingDismissed else { fallback?(); return }
        top.present(controller, animated: true)
    }

    // MARK: - Downloads (saved to a temp file, then handed to the share sheet: "In Dateien sichern" etc.)

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let dest = dir.appendingPathComponent(suggestedFilename.isEmpty ? "Lumen-Datei" : suggestedFilename)
        downloadFiles[ObjectIdentifier(download)] = dest
        completionHandler(dest)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let file = downloadFiles.removeValue(forKey: ObjectIdentifier(download)) else { return }
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        if let pop = sheet.popoverPresentationController {
            pop.sourceView = view
            pop.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
            pop.permittedArrowDirections = []
        }
        presentOnTop(sheet)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloadFiles.removeValue(forKey: ObjectIdentifier(download))
        let alert = UIAlertController(title: nil, message: "Die Datei konnte nicht gespeichert werden.", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        presentOnTop(alert)
    }
}
