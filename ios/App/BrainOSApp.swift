import SwiftUI
import PhotosUI
import Vision
import VisionKit
#if canImport(BrainSyncKit)
import BrainSyncKit
#endif

@main
struct BrainOSApp: App {
    @StateObject private var model = AppModel()
    var body: some Scene { WindowGroup { RootView().environmentObject(model).tint(Theme.accent) } }
}

/// Graphite + muted mint, as on the desktop (docs/ACCESSIBILITY.md). No gradients.
enum Theme { static let accent = Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 0x8E/255, green: 0xBF/255, blue: 0xA6/255, alpha: 1) : UIColor(red: 0x48/255, green: 0x6F/255, blue: 0x58/255, alpha: 1) }) }

struct RootView: View {
    @EnvironmentObject var m: AppModel
    var body: some View {
        if !m.paired { PairView() } else {
            TabView {
                CaptureView().tabItem { Label("Capture", systemImage: "square.and.pencil") }
                SearchView().tabItem { Label("Search", systemImage: "magnifyingglass") }
                ProjectsView().tabItem { Label("Projects", systemImage: "folder") }
                SyncView().tabItem { Label("Sync", systemImage: "arrow.triangle.2.circlepath") }
            }
        }
    }
}

struct DocRow: View {
    let d: Doc
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(d.title).font(.body)
            Text([d.type ?? d.kind, d.project].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
            if !d.snippet.isEmpty { Text(d.snippet.replacingOccurrences(of: "\n", with: " ")).font(.caption).lineLimit(2) }
        }
    }
}

// MARK: Pairing
struct PairView: View {
    @EnvironmentObject var m: AppModel
    @State private var payload = ""; @State private var name = UIDevice.current.name
    @State private var pending: PendingJoin?; @State private var status: String?; @State private var busy = false; @State private var scanning = false
    var body: some View {
        NavigationStack {
            Form {
                if let p = pending {
                    Section("Check that your computer shows the same code") {
                        Text(String(p.sas.prefix(3)) + " " + String(p.sas.suffix(3))).font(.system(size: 44, weight: .semibold, design: .monospaced)).accessibilityAddTraits(.isHeader)
                        Text("If the codes differ, someone may be intercepting the connection: cancel.").font(.footnote).foregroundStyle(.secondary)
                        Button("Codes match") { Task {
                            busy = true; status = "Approve on your computer; the vault then downloads (end-to-end encrypted)…"
                            do { let r = try await m.replica.completeJoin(p); m.library.rebuild(); status = "Synced \(r.applied) files."; m.paired = true } catch { status = error.localizedDescription; busy = false }
                        } }.disabled(busy)
                        Button("Cancel", role: .cancel) { pending = nil; status = "Cancelled." }.disabled(busy)
                    }
                } else {
                    Section("On your computer: Sync & Devices → Add a device") {
                        if DataScannerViewController.isSupported && DataScannerViewController.isAvailable { Button("Scan QR code") { scanning = true } }
                        TextField("Pairing text (brainos-pair:v1:…)", text: $payload, axis: .vertical).lineLimit(2...4).textInputAutocapitalization(.never).autocorrectionDisabled()
                        TextField("Name for this device", text: $name)
                        Button("Continue") { Task {
                            busy = true; status = "Contacting the relay…"
                            do { pending = try await m.replica.beginJoin(payload: payload, name: name, type: "phone", os: "iOS \(UIDevice.current.systemVersion)"); status = nil } catch { status = error.localizedDescription }
                            busy = false
                        } }.disabled(busy || !payload.hasPrefix("brainos-pair:"))
                    }
                }
                if let s = status { Section { Text(s).foregroundStyle(.secondary) } }
            }
            .navigationTitle("Connect to your vault")
            .sheet(isPresented: $scanning) { QRScanner { payload = $0; scanning = false }.ignoresSafeArea() }
        }
    }
}

struct QRScanner: UIViewControllerRepresentable {
    let onCode: (String) -> Void
    func makeUIViewController(context: Context) -> DataScannerViewController {
        let v = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])], isHighlightingEnabled: true)
        v.delegate = context.coordinator; try? v.startScanning(); return v
    }
    func updateUIViewController(_ v: DataScannerViewController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(onCode) }
    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        let onCode: (String) -> Void; init(_ f: @escaping (String) -> Void) { onCode = f }
        func dataScanner(_ s: DataScannerViewController, didAdd items: [RecognizedItem], allItems: [RecognizedItem]) {
            for case .barcode(let b) in items { if let v = b.payloadStringValue, v.hasPrefix("brainos-pair:") { onCode(v); return } }
        }
    }
}

// MARK: Capture (typed, dictated with the keyboard, or text read from a photo on-device)
struct CaptureView: View {
    @EnvironmentObject var m: AppModel
    @State private var text = ""; @State private var via = "typed"; @State private var msg: String?
    @State private var item: PhotosPickerItem?; @State private var recent: [Doc] = []; @State private var camera = false
    var body: some View {
        NavigationStack {
            List {
                Section {
                    TextField("A decision, an idea, something to remember… (the keyboard's microphone dictates)", text: $text, axis: .vertical).lineLimit(5...12)
                    HStack {
                        Button("Save") { m.capture(text, via: via); text = ""; via = "typed"; msg = "Saved. It syncs to your computer, where you review it in the Memory Inbox." }.buttonStyle(.borderedProminent).disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        Spacer()
                        PhotosPicker(selection: $item, matching: .images) { Label("Image", systemImage: "photo") }
                        if UIImagePickerController.isSourceTypeAvailable(.camera) { Button { camera = true } label: { Label("Photo", systemImage: "camera") } }
                    }.buttonStyle(.bordered)
                    if let msg { Text(msg).font(.footnote).foregroundStyle(.secondary) }
                }
                if m.replica.pending > 0 { Text("\(m.replica.pending) change(s) waiting to upload").font(.footnote).foregroundStyle(.secondary) }
                Section("Recent captures") { ForEach(recent) { d in NavigationLink(value: d) { DocRow(d: d) } }; if recent.isEmpty { Text("Nothing captured from this device yet.").foregroundStyle(.secondary) } }
            }
            .navigationTitle("Capture").navigationDestination(for: Doc.self) { NoteView(path: $0.path) }
            .onChange(of: item) { _, i in Task { if let d = try? await i?.loadTransferable(type: Data.self), let img = UIImage(data: d) { await ocr(img) } } }
            .sheet(isPresented: $camera) { CameraPicker { camera = false; if let i = $0 { Task { await ocr(i) } } } }
            .task(id: m.revision) { recent = m.library.recent(kind: "capture", limit: 20) }
        }
    }
    func ocr(_ img: UIImage) async {
        guard let cg = img.cgImage else { return }
        let req = VNRecognizeTextRequest(); req.recognitionLevel = .accurate; req.usesLanguageCorrection = true
        let result: String = await Task.detached { try? VNImageRequestHandler(cgImage: cg).perform([req]); return (req.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n") }.value
        if result.isEmpty { msg = "No text found in the image." } else { text = (text + "\n" + result).trimmingCharacters(in: .whitespacesAndNewlines); via = "ocr" }
    }
}

struct CameraPicker: UIViewControllerRepresentable {
    let done: (UIImage?) -> Void
    func makeUIViewController(context: Context) -> UIImagePickerController { let p = UIImagePickerController(); p.sourceType = .camera; p.delegate = context.coordinator; return p }
    func updateUIViewController(_ v: UIImagePickerController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(done) }
    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let done: (UIImage?) -> Void; init(_ d: @escaping (UIImage?) -> Void) { done = d }
        func imagePickerController(_ p: UIImagePickerController, didFinishPickingMediaWithInfo i: [UIImagePickerController.InfoKey: Any]) { done(i[.originalImage] as? UIImage) }
        func imagePickerControllerDidCancel(_ p: UIImagePickerController) { done(nil) }
    }
}

// MARK: Search
struct SearchView: View {
    @EnvironmentObject var m: AppModel
    @State private var q = ""; @State private var hits: [Doc] = []
    var body: some View {
        NavigationStack {
            List {
                Text(q.isEmpty ? "Recently changed" : "\(hits.count) result(s) · works offline").font(.footnote).foregroundStyle(.secondary)
                ForEach(hits) { d in NavigationLink(value: d) { DocRow(d: d) } }
            }
            .navigationTitle("Search").searchable(text: $q, prompt: "Search memories, projects, manuals").navigationDestination(for: Doc.self) { NoteView(path: $0.path) }
            .task(id: "\(q)\(m.revision)") { hits = q.isEmpty ? m.library.recent() : m.library.search(q) }
        }
    }
}

// MARK: Projects, tasks, handoffs
struct ProjectsView: View {
    @EnvironmentObject var m: AppModel
    @State private var projects: [Doc] = []; @State private var tasks: [TaskItem] = []; @State private var handoffs: [Doc] = []
    var body: some View {
        NavigationStack {
            List {
                Section("Projects") {
                    ForEach(projects) { p in NavigationLink(value: p) { VStack(alignment: .leading) { Text(p.project ?? p.title).fontWeight(.medium); Text(frontmatter(p.snippet).1.split(separator: "\n").filter { !$0.hasPrefix("#") && !$0.isEmpty }.prefix(2).joined(separator: " ")).font(.caption).lineLimit(2) } } }
                    if projects.isEmpty { Text("No projects in this vault.").foregroundStyle(.secondary) }
                }
                Section("Open tasks (\(tasks.count))") { ForEach(tasks) { t in HStack(alignment: .top) { Text("☐").foregroundStyle(Theme.accent); VStack(alignment: .leading) { Text(t.text); Text(t.project).font(.caption).foregroundStyle(.secondary) } } } }
                Section("Recent handoffs") { ForEach(handoffs) { d in NavigationLink(value: d) { DocRow(d: d) } }; if handoffs.isEmpty { Text("No session handoffs yet.").foregroundStyle(.secondary) } }
            }
            .navigationTitle("Projects").navigationDestination(for: Doc.self) { NoteView(path: $0.path) }
            .task(id: m.revision) { projects = m.library.projects(); tasks = m.library.tasks(); handoffs = m.library.recent(kind: "handoff", limit: 10) }
        }
    }
}

// MARK: Sync
struct SyncView: View {
    @EnvironmentObject var m: AppModel
    @State private var confirm = false
    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("Vault", value: m.replica.vaultName); LabeledContent("Relay", value: m.replica.relay).font(.footnote)
                    LabeledContent("Last sync", value: m.replica.lastSync.map { String($0.prefix(16)).replacingOccurrences(of: "T", with: " ") } ?? "never")
                    LabeledContent("Waiting to upload", value: "\(m.replica.pending)")
                    if let r = m.lastReport { LabeledContent("Last result", value: "↑\(r.pushed) ↓\(r.applied)\(r.conflicts.isEmpty ? "" : " · \(r.conflicts.count) conflict copies")\(r.errors.isEmpty ? "" : " · \(r.errors.count) rejected")") }
                    if let e = m.lastError { Text(e).foregroundStyle(.red) }
                }
                Section {
                    Button(m.syncing ? "Syncing…" : "Sync now") { Task { await m.sync() } }.disabled(m.syncing)
                    Button("Remove vault from this phone", role: .destructive) { confirm = true }
                }
                Section { Text("Everything is end-to-end encrypted with keys kept in the iOS Keychain. The relay only stores ciphertext. Sync runs when you open the app and after each capture; background refresh is not implemented yet.").font(.footnote).foregroundStyle(.secondary) }
            }
            .navigationTitle("Sync")
            .confirmationDialog("This deletes the vault copy and its key from this phone. Your computer keeps everything. Revoke this device on the computer to cut its access.", isPresented: $confirm, titleVisibility: .visible) {
                Button("Remove", role: .destructive) { m.replica.unpair(); m.library.rebuild(); m.paired = false }
            }
        }
    }
}

// MARK: Note viewer
struct NoteView: View {
    @EnvironmentObject var m: AppModel
    let path: String
    var body: some View {
        let text = (try? String(contentsOf: m.replica.file(path), encoding: .utf8)) ?? "(not on this device)", (fm, body) = frontmatter(text)
        ScrollView {
            VStack(alignment: .leading, spacing: 6) {
                Text(path).font(.caption).foregroundStyle(.secondary)
                if !fm.isEmpty { Text(fm.filter { ["type", "project", "status", "date", "agent", "confidence"].contains($0.key) }.sorted { $0.key < $1.key }.map { "\($0.key): \($0.value)" }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary) }
                ForEach(Array(body.split(separator: "\n", omittingEmptySubsequences: false).enumerated()), id: \.offset) { _, l in line(String(l)) }
            }.padding()
        }.navigationBarTitleDisplayMode(.inline)
    }
    @ViewBuilder func line(_ l: String) -> some View {
        if l.hasPrefix("# ") { Text(l.dropFirst(2)).font(.title2.bold()).accessibilityAddTraits(.isHeader) }
        else if l.hasPrefix("## ") { Text(l.dropFirst(3)).font(.headline).padding(.top, 6).accessibilityAddTraits(.isHeader) }
        else if l.hasPrefix("### ") { Text(l.dropFirst(4)).font(.subheadline.bold()).accessibilityAddTraits(.isHeader) }
        else if l.range(of: #"^\s*-\s+\[ \]\s"#, options: .regularExpression) != nil { Text("☐ " + (l.components(separatedBy: "] ").dropFirst().joined(separator: "] "))) }
        else if l.range(of: #"^\s*-\s+\[[xX]\]\s"#, options: .regularExpression) != nil { Text("☑ " + (l.components(separatedBy: "] ").dropFirst().joined(separator: "] "))).foregroundStyle(.secondary) }
        else if l.range(of: #"^\s*[-*]\s"#, options: .regularExpression) != nil { Text("•  " + l.trimmingCharacters(in: .whitespaces).dropFirst(2)) }
        else if l.trimmingCharacters(in: .whitespaces).isEmpty { Spacer().frame(height: 4) }
        else { Text(l.replacingOccurrences(of: #"\*\*([^*]+)\*\*"#, with: "$1", options: .regularExpression)) }
    }
}
