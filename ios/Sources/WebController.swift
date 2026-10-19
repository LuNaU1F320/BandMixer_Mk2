import UIKit
import UniformTypeIdentifiers
import WebKit
import PhotosUI

@MainActor
private final class WeakWebBridge: NSObject, WKScriptMessageHandler {
    weak var owner: WebController?
    init(_ owner: WebController) { self.owner = owner }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) { owner?.receive(message) }
}

private final class LocalAssets: NSObject, WKURLSchemeHandler {
    let library: URL
    init(library: URL) { self.library = library }
    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        do {
            guard let url = urlSchemeTask.request.url, url.host == "app" else { throw AppFailure("잘못된 앱 주소입니다.") }
            let base: URL
            let relative: String
            if url.path.hasPrefix("/web/") {
                guard let web = Bundle.main.resourceURL?.appendingPathComponent("web", isDirectory: true) else { throw AppFailure("앱 화면이 없습니다.") }
                base = web; relative = String(url.path.dropFirst(5))
            } else if url.path.hasPrefix("/library/") {
                base = library; relative = String(url.path.dropFirst(9))
                guard ["jpg", "jpeg", "png", "webp"].contains(URL(fileURLWithPath: relative).pathExtension.lowercased()) else { throw AppFailure("지원하지 않는 이미지입니다.") }
            } else { throw AppFailure("지원하지 않는 앱 주소입니다.") }
            let resolvedBase = base.resolvingSymlinksInPath().standardizedFileURL
            let file = base.appendingPathComponent(relative).resolvingSymlinksInPath().standardizedFileURL
            guard file.path.hasPrefix(resolvedBase.path + "/") else { throw AppFailure("허용되지 않는 앱 경로입니다.") }
            let data = try Data(contentsOf: file)
            let types = ["html":"text/html", "js":"application/javascript", "css":"text/css", "svg":"image/svg+xml", "png":"image/png", "jpg":"image/jpeg", "jpeg":"image/jpeg", "webp":"image/webp"]
            urlSchemeTask.didReceive(URLResponse(url: url, mimeType: types[file.pathExtension] ?? "application/octet-stream", expectedContentLength: data.count, textEncodingName: "utf-8"))
            urlSchemeTask.didReceive(data); urlSchemeTask.didFinish()
        } catch { urlSchemeTask.didFailWithError(error) }
    }
    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}
}

@MainActor
final class WebController: UIViewController, WKNavigationDelegate, WKUIDelegate, UIDocumentPickerDelegate, PHPickerViewControllerDelegate {
    let model: AppModel
    private var web: WKWebView!
    private var picking = false
    private var pageReady = false
    private var coverTrackID: String?
    private var viewportSize = CGSize.zero
    private var viewportRefresh: Task<Void, Never>?
    init(model: AppModel) { self.model = model; super.init(nibName: nil, bundle: nil) }
    required init?(coder: NSCoder) { fatalError("init(coder:) is unavailable") }
    override func viewDidLoad() {
        super.viewDidLoad()
        do {
            let config = WKWebViewConfiguration()
            config.setURLSchemeHandler(LocalAssets(library: model.library.root), forURLScheme: "bandmixer")
            let bridge = try String(contentsOf: Bundle.main.url(forResource: "Bridge", withExtension: "js")!, encoding: .utf8)
            config.userContentController.addUserScript(WKUserScript(source: bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            config.userContentController.add(WeakWebBridge(self), name: "bandMixer")
            web = WKWebView(frame: .zero, configuration: config)
            web.allowsLinkPreview = false
            web.navigationDelegate = self; web.uiDelegate = self; web.translatesAutoresizingMaskIntoConstraints = false
            view.backgroundColor = .systemBackground; view.addSubview(web)
            NSLayoutConstraint.activate([
                web.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor), web.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
                web.leadingAnchor.constraint(equalTo: view.leadingAnchor), web.trailingAnchor.constraint(equalTo: view.trailingAnchor)
            ])
            model.emit = { [weak self] callback, payload in
                guard self?.pageReady == true, let name = try? JSONEncoder().encode(callback), let key = String(data: name, encoding: .utf8), let value = String(data: payload, encoding: .utf8) else { return }
                self?.web.evaluateJavaScript("window.__bandmixerReceive(\(key),\(value));", completionHandler: nil)
            }
            web.load(URLRequest(url: URL(string: "bandmixer://app/web/index.html")!))
        } catch { let label = UILabel(); label.text = error.localizedDescription; label.numberOfLines = 0; view = label }
    }
    deinit { viewportRefresh?.cancel() }
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        guard let web, web.bounds.size != viewportSize else { return }
        viewportSize = web.bounds.size
        refreshViewportAfterActivation()
    }
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        refreshViewportAfterActivation()
    }
    func refreshViewportAfterActivation() {
        viewportRefresh?.cancel()
        guard pageReady else { return }
        viewportRefresh = Task { @MainActor [weak self] in
            await Task.yield()
            guard !Task.isCancelled, let self else { return }
            self.view.layoutIfNeeded()
            self.syncViewportWidth()
            // UIKit/WebKit may finish a resumed scene's geometry on different turns.
            do { try await Task.sleep(for: .milliseconds(300)) } catch { return }
            guard !Task.isCancelled else { return }
            self.view.layoutIfNeeded()
            self.syncViewportWidth()
        }
    }
    private func syncViewportWidth() {
        guard pageReady, UIApplication.shared.applicationState != .background,
              let web, web.bounds.width > 0 else { return }
        let width = Int(web.bounds.width.rounded())
        web.evaluateJavaScript("window.__bandmixerSyncViewport?.(\(width));", completionHandler: nil)
    }
    func receive(_ message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.protocol == "bandmixer", message.frameInfo.securityOrigin.host == "app",
              let body = message.body as? [String: Any], let command = body["command"] as? String, let args = body["args"] as? [Any] else { return }
        if command == "ready" { pageReady = true; refreshViewportAfterActivation() }
        model.command(command, args: args, pick: { [weak self] in self?.pick() },
            pickCover: { [weak self] id in self?.pickCover(id) })
    }
    private func pick() {
        guard !picking, presentedViewController == nil else { return }
        picking = true
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.audio], asCopy: false)
        picker.delegate = self; picker.allowsMultipleSelection = false; present(picker, animated: true)
    }
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { picking = false }
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        picking = false; if let url = urls.first { model.start(.file(url)) }
    }
    private func pickCover(_ id: String) {
        guard !picking, presentedViewController == nil else { return }
        picking = true; coverTrackID = id
        var configuration = PHPickerConfiguration()
        configuration.filter = .images; configuration.selectionLimit = 1
        let picker = PHPickerViewController(configuration: configuration)
        picker.delegate = self; present(picker, animated: true)
    }
    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        let id = coverTrackID; coverTrackID = nil
        guard let id, let provider = results.first?.itemProvider else { picking = false; return }
        // The provider's temporary URL is valid only during this callback. Downsample before returning.
        provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { [weak self] url, error in
            let result: Result<Data, Error> = Result {
                guard let url else { throw error ?? AppFailure("선택한 사진을 가져올 수 없습니다.") }
                return try CoverArtwork.jpeg(file: url)
            }
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.picking = false
                do {
                    try self.model.library.setCover(id, jpeg: result.get())
                    self.model.sendLibrary()
                } catch { self.model.showError(error) }
            }
        }
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url
        decisionHandler(url?.scheme == "bandmixer" && url?.host == "app" ? .allow : .cancel)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { pageReady = false; webView.reload() }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = UIAlertController(title: "BandMixer", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "확인", style: .default) { _ in completionHandler() }); present(alert, animated: true)
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = UIAlertController(title: "BandMixer", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "취소", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "확인", style: .default) { _ in completionHandler(true) }); present(alert, animated: true)
    }
}
