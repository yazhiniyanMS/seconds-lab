import SwiftUI
import ServiceManagement

final class AppDelegate: NSObject, NSApplicationDelegate {
    var engine: Engine?
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false } // keeps syncing + menu bar
    func applicationWillTerminate(_ n: Notification) { MainActor.assumeIsolated { engine?.stop() } }
}

@main
struct BrainOSApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) var delegate
    @StateObject private var engine = Engine()
    @StateObject private var router = Router()
    @StateObject private var status = MenuStatus()
    @Environment(\.openWindow) private var openWindow

    var body: some Scene {
        Window("BrainOS", id: "main") {
            ContentView(engine: engine, router: router)
                .frame(minWidth: 900, minHeight: 600)
                .onAppear { delegate.engine = engine; if engine.baseURL == nil, case .starting = engine.state { engine.start() }; status.bind(engine) }
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 1280, height: 820)
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("New Memory") { router.go("#/new") }.keyboardShortcut("n")
                Button("Quick Capture") { router.run("window.openCapture && openCapture()") }.keyboardShortcut("n", modifiers: [.command, .shift])
            }
            CommandGroup(after: .textEditing) {
                Button("Search") { router.find() }.keyboardShortcut("f")
            }
            CommandMenu("Go") {
                Button("Overview") { router.go("#/overview") }.keyboardShortcut("1")
                Button("Search & Context") { router.go("#/search") }.keyboardShortcut("2")
                Button("Graph") { router.go("#/graph") }.keyboardShortcut("3")
                Button("Projects") { router.go("#/projects") }.keyboardShortcut("4")
                Button("Memory Inbox") { router.go("#/inbox") }.keyboardShortcut("5")
                Button("Sync & Devices") { router.go("#/sync") }.keyboardShortcut("6")
                Button("AI Connections") { router.go("#/ai") }.keyboardShortcut("7")
                Button("Settings") { router.go("#/settings") }.keyboardShortcut("8")
                Divider()
                Button("Reload") { router.reload() }.keyboardShortcut("r")
            }
        }

        MenuBarExtra {
            MenuContent(engine: engine, router: router, status: status, open: { openWindow(id: "main"); NSApp.activate(ignoringOtherApps: true) })
        } label: {
            Image(systemName: "brain")
            if status.nextActions > 0 { Text("\(status.nextActions)") }
        }
    }
}

struct ContentView: View {
    @ObservedObject var engine: Engine
    @ObservedObject var router: Router
    var body: some View {
        switch engine.state {
        case .running(let url):
            ZStack(alignment: .topLeading) {
                BrainWebView(url: url, router: router).ignoresSafeArea()
                DragStrip().frame(height: 10).frame(maxWidth: .infinity).ignoresSafeArea()      // top edge, full width
                DragStrip().frame(width: 200, height: 52).ignoresSafeArea()                      // beside the traffic lights
                WindowChrome().frame(width: 0, height: 0)
            }
        case .starting:
            VStack(spacing: 12) { ProgressView(); Text("Starting BrainOS…").foregroundStyle(.secondary) }
                .frame(maxWidth: .infinity, maxHeight: .infinity).background(Color(nsColor: NSColor(red: 0x10/255, green: 0x12/255, blue: 0x11/255, alpha: 1)))
        case .failed(let msg):
            VStack(alignment: .leading, spacing: 12) {
                Text("BrainOS could not start").font(.title2).bold()
                ScrollView { Text(msg).font(.system(.body, design: .monospaced)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }
                HStack { Button("Try again") { engine.start() }; Button("Open nodejs.org") { NSWorkspace.shared.open(URL(string: "https://nodejs.org")!) } }
            }.padding(24).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }
}

/// Menu bar: today's next actions, inbox count, sync, login item.
@MainActor
final class MenuStatus: ObservableObject {
    @Published var nextActions = 0
    @Published var actions: [String] = []
    @Published var inbox = 0
    @Published var syncSummary = ""
    @Published var openAtLogin = SMAppService.mainApp.status == .enabled
    private var timer: Timer?
    private weak var engine: Engine?

    func bind(_ e: Engine) {
        engine = e
        guard timer == nil else { return }
        timer = Timer.scheduledTimer(withTimeInterval: 300, repeats: true) { [weak self] _ in Task { @MainActor in await self?.refresh() } }
        Task { try? await Task.sleep(nanoseconds: 4_000_000_000); await refresh() }
    }
    func refresh() async {
        guard let e = engine else { return }
        if let t = await e.api("api/today") {
            let na = t["next_actions"] as? [[String: Any]] ?? []
            nextActions = na.count
            actions = na.prefix(5).map { "[\($0["project"] as? String ?? "")] \($0["action"] as? String ?? "")" }
            inbox = (t["inbox"] as? [String: Any])?["pending"] as? Int ?? 0
        }
        if let s = await e.api("api/sync/devices") { syncSummary = (s["configured"] as? Bool ?? false) ? (s["summary"] as? String ?? "") : "" }
    }
    func toggleLogin() {
        do { if openAtLogin { try SMAppService.mainApp.unregister() } else { try SMAppService.mainApp.register() } } catch { NSSound.beep() }
        openAtLogin = SMAppService.mainApp.status == .enabled
    }
}

struct MenuContent: View {
    @ObservedObject var engine: Engine
    @ObservedObject var router: Router
    @ObservedObject var status: MenuStatus
    let open: () -> Void
    var body: some View {
        Button("Open BrainOS") { open() }
        Button("New Memory…") { open(); router.go("#/new") }
        Divider()
        if status.actions.isEmpty { Text("No next actions recorded") } else {
            Text("Next actions")
            ForEach(status.actions, id: \.self) { a in Button(a) { open(); router.go("#/overview") } }
        }
        if status.inbox > 0 { Button("Memory inbox: \(status.inbox) to review") { open(); router.go("#/inbox") } }
        Divider()
        if !status.syncSummary.isEmpty {
            Text("Sync: \(status.syncSummary)")
            Button("Sync Now") { Task { _ = await engine.api("api/sync/now", method: "POST"); await status.refresh() } }
        }
        Button("Refresh") { Task { await status.refresh() } }
        Toggle("Open at Login", isOn: Binding(get: { status.openAtLogin }, set: { _ in status.toggleLogin() }))
        Divider()
        Button("Quit BrainOS") { NSApp.terminate(nil) }.keyboardShortcut("q")
    }
}
