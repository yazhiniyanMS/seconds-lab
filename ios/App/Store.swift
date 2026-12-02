import Foundation
import SQLite3
import Security
#if canImport(BrainSyncKit)
import BrainSyncKit
#endif

/// Secrets in the iOS Keychain (this device only, available after first unlock). A developer build without keychain
/// entitlements (errSecMissingEntitlement, e.g. an ad-hoc-signed simulator build) falls back to a file with complete
/// data protection; a properly signed build always uses the Keychain.
final class KeychainSecretStore: SecretStore {
    private let service = "app.brainos.ios"
    private let fallbackDir: URL = { let d = ((try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)) ?? FileManager.default.temporaryDirectory).appendingPathComponent("secrets-fallback"); try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true); return d }()
    private func query(_ name: String) -> [String: Any] { [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: name] }
    func get(_ name: String) -> Data? {
        var q = query(name); q[kSecReturnData as String] = true; var out: AnyObject?
        if SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data { return d }
        return try? Data(contentsOf: fallbackDir.appendingPathComponent(name))
    }
    @discardableResult func put(_ name: String, _ value: Data) -> Bool {
        delete(name); var q = query(name); q[kSecValueData as String] = value; q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let st = SecItemAdd(q as CFDictionary, nil)
        if st == errSecSuccess { return true }
        guard st == errSecMissingEntitlement else { return false }
        return (try? value.write(to: fallbackDir.appendingPathComponent(name), options: [.atomic, .completeFileProtection])) != nil
    }
    func delete(_ name: String) { SecItemDelete(query(name) as CFDictionary); try? FileManager.default.removeItem(at: fallbackDir.appendingPathComponent(name)) }
}

struct Doc: Identifiable, Hashable { let path: String; let title: String; let kind: String; let type: String?; let project: String?; var snippet = ""; var updated = Date.distantPast; var id: String { path } }
struct TaskItem: Identifiable { let project: String; let text: String; let line: Int; var id: String { "\(project):\(line)" } }

func frontmatter(_ text: String) -> ([String: String], String) {
    guard text.hasPrefix("---\n"), let end = text.range(of: "\n---", range: text.index(text.startIndex, offsetBy: 4)..<text.endIndex) else { return ([:], text) }
    var m: [String: String] = [:]
    for l in text[text.index(text.startIndex, offsetBy: 4)..<end.lowerBound].split(separator: "\n") {
        guard let c = l.firstIndex(of: ":"), l.first?.isLetter == true else { continue }
        let k = String(l[..<c]), v = l[l.index(after: c)...].trimmingCharacters(in: .whitespaces).trimmingCharacters(in: CharacterSet(charactersIn: "\"'"))
        if !v.isEmpty, !v.hasPrefix("["), !v.hasPrefix("{") { m[k] = v }
    }
    let rest = text[end.upperBound...]; return (m, String(rest.drop(while: { $0 != "\n" }).dropFirst()))
}

/// Full-text index (SQLite FTS5) over the replica's Markdown. Derived data: rebuilt from the files at any time.
final class Library {
    private var db: OpaquePointer?
    let replica: Replica
    init(replica: Replica, url: URL) {
        self.replica = replica
        sqlite3_open(url.path, &db)
        exec("CREATE VIRTUAL TABLE IF NOT EXISTS docs USING fts5(path UNINDEXED, title, body, kind UNINDEXED, type UNINDEXED, project UNINDEXED, updated UNINDEXED, tokenize='unicode61 remove_diacritics 2')")
    }
    deinit { sqlite3_close(db) }
    private func exec(_ sql: String) { sqlite3_exec(db, sql, nil, nil, nil) }
    private func kindOf(_ p: String) -> String {
        if p.hasPrefix("brain/") || p.contains("/memory/") { return "memory" }; if p.hasPrefix("inbox/raw/") { return "capture" }; if p.hasPrefix("inbox/") { return "proposal" }
        if p.contains("/sessions/") { return "handoff" }; if p.hasPrefix("manuals/") || p.contains("/manuals/") { return "manual" }; if p.hasPrefix("projects/") { return "project" }; return "note"
    }
    @discardableResult func rebuild() -> Int {
        exec("BEGIN; DELETE FROM docs"); var n = 0
        let root = replica.root
        if let en = FileManager.default.enumerator(at: root, includingPropertiesForKeys: [.isRegularFileKey, .contentModificationDateKey]) {
            for case let f as URL in en {
                let rel = String(f.path.dropFirst(root.path.count + 1))
                if let top = rel.split(separator: "/").first, ["system", "archive", "templates"].contains(String(top)) { en.skipDescendants(); continue }
                guard f.pathExtension == "md", !f.lastPathComponent.hasPrefix("."), let text = try? String(contentsOf: f, encoding: .utf8) else { continue }
                let (fm, body) = frontmatter(text)
                let title = fm["title"] ?? body.split(separator: "\n").first(where: { $0.hasPrefix("# ") }).map { String($0.dropFirst(2)) } ?? (rel.hasPrefix("inbox/raw/") ? body.split(separator: "\n").first(where: { !$0.trimmingCharacters(in: .whitespaces).isEmpty }).map { String($0.prefix(80)) } : nil) ?? f.deletingPathExtension().lastPathComponent.components(separatedBy: "--")[0].replacingOccurrences(of: "-", with: " ")
                let project = fm["project"] ?? (rel.hasPrefix("projects/") ? String(rel.split(separator: "/")[1]) : nil)
                let mod = ((try? f.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? Date()).timeIntervalSince1970
                var st: OpaquePointer?
                sqlite3_prepare_v2(db, "INSERT INTO docs(path,title,body,kind,type,project,updated) VALUES (?,?,?,?,?,?,?)", -1, &st, nil)
                for (i, v) in [rel, title, body, kindOf(rel), fm["type"] ?? "", project ?? "", String(mod)].enumerated() { sqlite3_bind_text(st, Int32(i + 1), v, -1, unsafeBitCast(-1, to: sqlite3_destructor_type.self)) }
                sqlite3_step(st); sqlite3_finalize(st); n += 1
            }
        }
        exec("COMMIT"); return n
    }
    private func rows(_ sql: String, _ args: [String] = []) -> [Doc] {
        var st: OpaquePointer?; var out: [Doc] = []
        guard sqlite3_prepare_v2(db, sql, -1, &st, nil) == SQLITE_OK else { return [] }
        for (i, a) in args.enumerated() { sqlite3_bind_text(st, Int32(i + 1), a, -1, unsafeBitCast(-1, to: sqlite3_destructor_type.self)) }
        func s(_ c: Int32) -> String { sqlite3_column_text(st, c).map { String(cString: $0) } ?? "" }
        while sqlite3_step(st) == SQLITE_ROW { out.append(Doc(path: s(0), title: s(1), kind: s(2), type: s(3).isEmpty ? nil : s(3), project: s(4).isEmpty ? nil : s(4), snippet: s(5), updated: Date(timeIntervalSince1970: Double(s(6)) ?? 0))) }
        sqlite3_finalize(st); return out
    }
    func search(_ q: String, limit: Int = 50) -> [Doc] {
        let terms = q.lowercased().split(whereSeparator: { !$0.isLetter && !$0.isNumber }).map(String.init)
        guard !terms.isEmpty else { return [] }
        let sel = "SELECT path,title,kind,type,project,snippet(docs,2,'[',']','…',12),updated FROM docs WHERE docs MATCH ? ORDER BY CAST(updated AS REAL) DESC LIMIT \(limit)"
        let inTitle = rows(sel, ["title:" + terms.map { "\($0)*" }.joined(separator: " ")]), any = rows(sel, [terms.map { "\($0)*" }.joined(separator: " ")])
        return Array((inTitle + any.filter { a in !inTitle.contains { $0.path == a.path } }).prefix(limit))
    }
    func recent(kind: String? = nil, limit: Int = 30) -> [Doc] { rows("SELECT path,title,kind,type,project,'',updated FROM docs \(kind != nil ? "WHERE kind = ?" : "") ORDER BY CAST(updated AS REAL) DESC LIMIT \(limit)", kind.map { [$0] } ?? []) }
    func projects() -> [Doc] { rows("SELECT path,title,kind,type,project,substr(body,1,400),updated FROM docs WHERE path LIKE 'projects/%/STATUS.md' ORDER BY project") }
    func tasks() -> [TaskItem] {
        let dir = replica.root.appendingPathComponent("projects"); var out: [TaskItem] = []
        for p in ((try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []).sorted() {
            guard let text = try? String(contentsOf: dir.appendingPathComponent(p).appendingPathComponent("TASKS.md"), encoding: .utf8) else { continue }
            for (i, l) in text.split(separator: "\n", omittingEmptySubsequences: false).enumerated() { if let r = l.range(of: #"^\s*-\s+\[ \]\s+(.+)$"#, options: .regularExpression) { out.append(TaskItem(project: p, text: String(l[r]).replacingOccurrences(of: #"^\s*-\s+\[ \]\s+"#, with: "", options: .regularExpression), line: i + 1)) } }
        }
        return out
    }
}

/// App-wide state. Replica changes are serialised by being driven from the main actor.
@MainActor final class AppModel: ObservableObject {
    let replica: Replica; let library: Library
    @Published var paired: Bool; @Published var revision = 0
    @Published var lastError: String?; @Published var lastReport: SyncReport?; @Published var syncing = false
    init() {
        let base = (try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)) ?? FileManager.default.temporaryDirectory
        replica = Replica(root: base.appendingPathComponent("vault"), stateDir: base.appendingPathComponent("state"), secrets: KeychainSecretStore())
        library = Library(replica: replica, url: base.appendingPathComponent("library.sqlite"))
        paired = replica.paired
    }
    func sync() async {
        guard replica.paired, !syncing else { return }
        syncing = true; defer { syncing = false }
        do { lastReport = try await replica.syncNow(); lastError = nil; library.rebuild(); revision += 1 } catch { lastError = error.localizedDescription }
    }
    /// A capture is a new file in inbox/raw; the desktop turns it into reviewable proposals.
    func capture(_ text: String, via: String) {
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd-HHmmss"
        let path = "inbox/raw/\(f.string(from: Date()))-phone-\(BrainCrypto.randomHex(2)).md"
        let body = "---\nsource: phone\ncaptured_via: \(via)\ncaptured: \(ISO8601DateFormatter().string(from: Date()))\n---\n\(text.trimmingCharacters(in: .whitespacesAndNewlines))\n"
        do { try replica.writeLocal(path, Data(body.utf8)); library.rebuild(); revision += 1; Task { await sync() } } catch { lastError = error.localizedDescription }
    }
}
