import SwiftUI
import WebKit

/// The BrainOS UI in a WebKit view, with native JavaScript dialogs, external links in the default browser,
/// and keyboard commands routed to the page.
struct BrainWebView: NSViewRepresentable {
    let url: URL
    @ObservedObject var router: Router

    func makeCoordinator() -> Coordinator { Coordinator(origin: url) }

    func makeNSView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .nonPersistent() // the session token lives in the page only; nothing cached on disk
        cfg.applicationNameForUserAgent = "BrainOSMac"
        let v = WKWebView(frame: .zero, configuration: cfg)
        v.navigationDelegate = context.coordinator
        v.uiDelegate = context.coordinator
        v.allowsBackForwardNavigationGestures = true
        v.setValue(false, forKey: "drawsBackground") // no white flash; the page paints its own background
        v.load(URLRequest(url: url))
        context.coordinator.web = v
        router.web = v
        return v
    }
    func updateNSView(_ v: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let origin: URL
        weak var web: WKWebView?
        init(origin: URL) { self.origin = origin }

        private func isLocal(_ u: URL?) -> Bool { u?.host == origin.host && u?.port == origin.port }

        func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            if let u = a.request.url, !isLocal(u), ["http", "https", "mailto"].contains(u.scheme ?? "") { NSWorkspace.shared.open(u); decisionHandler(.cancel); return }
            decisionHandler(.allow)
        }
        // target=_blank links
        func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let u = a.request.url { if isLocal(u) { w.load(a.request) } else { NSWorkspace.shared.open(u) } }
            return nil
        }
        // WebKit drops alert/confirm/prompt unless the app provides them; the UI uses them for revoke, rename, etc.
        func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping () -> Void) {
            let a = NSAlert(); a.messageText = m; a.addButton(withTitle: "OK"); present(a, w) { _ in completionHandler() }
        }
        func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
            let a = NSAlert(); a.messageText = m; a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancel")
            present(a, w) { completionHandler($0 == .alertFirstButtonReturn) }
        }
        func webView(_ w: WKWebView, runJavaScriptTextInputPanelWithPrompt p: String, defaultText: String?, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
            let a = NSAlert(); a.messageText = p; a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancel")
            let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24)); field.stringValue = defaultText ?? ""; a.accessoryView = field
            a.window.initialFirstResponder = field
            present(a, w) { completionHandler($0 == .alertFirstButtonReturn ? field.stringValue : nil) }
        }
        private func present(_ a: NSAlert, _ w: WKWebView, _ done: @escaping (NSApplication.ModalResponse) -> Void) {
            if let win = w.window { a.beginSheetModal(for: win, completionHandler: done) } else { done(a.runModal()) }
        }
    }
}

/// Lets menus and shortcuts drive the page.
@MainActor
final class Router: ObservableObject {
    weak var web: WKWebView?
    func go(_ hash: String) { web?.evaluateJavaScript("location.hash = '\(hash)'") }
    func reload() { web?.reload() }
    func run(_ js: String) { web?.evaluateJavaScript(js) }
    func find() { web?.evaluateJavaScript("window.spotlight && window.spotlight.open()") }
}

/// Makes the window chrome native-looking: transparent unified title bar with the page drawn underneath (the web
/// toolbar reserves space for the traffic lights), plus a drag strip so the window can be moved from the toolbar.
final class ChromeView: NSView {
    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        guard let w = window else { return }
        w.styleMask.insert(.fullSizeContentView)
        w.titlebarAppearsTransparent = true
        w.titleVisibility = .hidden
        w.toolbar = nil
        w.titlebarSeparatorStyle = .none
        w.backgroundColor = NSColor(name: nil) { $0.bestMatch(from: [.darkAqua]) == .darkAqua ? NSColor(red: 0x1C/255, green: 0x1C/255, blue: 0x1E/255, alpha: 1) : NSColor(red: 0xF5/255, green: 0xF5/255, blue: 0xF7/255, alpha: 1) }
    }
}
struct WindowChrome: NSViewRepresentable {
    func makeNSView(context: Context) -> NSView { ChromeView() }
    func updateNSView(_ v: NSView, context: Context) {}
}
final class DragView: NSView {
    override var mouseDownCanMoveWindow: Bool { true }
    override func mouseDown(with e: NSEvent) { if e.clickCount == 2 { window?.performZoom(nil) } else { super.mouseDown(with: e) } }
}
struct DragStrip: NSViewRepresentable {
    func makeNSView(context: Context) -> NSView { DragView() }
    func updateNSView(_ v: NSView, context: Context) {}
}
