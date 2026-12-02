import Foundation

/// Runs the bundled BrainOS engine (`brain start`) as a supervised child process on a free loopback port.
/// The engine creates ~/BrainVault on first run (or uses the configured vault) and prints its tokenised UI URL.
@MainActor
final class Engine: ObservableObject {
    enum State: Equatable { case starting, running(URL), failed(String) }
    @Published var state: State = .starting
    @Published var log: [String] = []
    private var process: Process?
    private var restarts = 0
    var baseURL: URL? { if case .running(let u) = state { return URL(string: "http://127.0.0.1:\(u.port ?? 0)") } ; return nil }
    var token: String? { if case .running(let u) = state { return u.fragment?.replacingOccurrences(of: "token=", with: "") } ; return nil }

    /// Node from Homebrew, the official installer, nvm, or the login shell's PATH.
    static func findNode() -> String? {
        let fm = FileManager.default
        var candidates = ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"]
        let nvm = (NSHomeDirectory() as NSString).appendingPathComponent(".nvm/versions/node")
        if let vs = try? fm.contentsOfDirectory(atPath: nvm) { candidates += vs.sorted(by: >).map { "\(nvm)/\($0)/bin/node" } }
        if let c = candidates.first(where: { fm.isExecutableFile(atPath: $0) }) { return c }
        let p = Process(); p.executableURL = URL(fileURLWithPath: "/bin/zsh"); p.arguments = ["-lc", "command -v node"]
        let out = Pipe(); p.standardOutput = out; p.standardError = Pipe()
        try? p.run(); p.waitUntilExit()
        let s = String(data: out.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return s.isEmpty ? nil : s
    }

    /// 7878 (the documented integration/extension address) when free, otherwise any free loopback port.
    static func freePort() -> Int { bindPort(7878) ?? bindPort(0) ?? 0 }
    private static func bindPort(_ want: UInt16) -> Int? {
        let fd = socket(AF_INET, SOCK_STREAM, 0); defer { close(fd) }
        var addr = sockaddr_in(); addr.sin_family = sa_family_t(AF_INET); addr.sin_addr.s_addr = inet_addr("127.0.0.1"); addr.sin_port = want.bigEndian
        var len = socklen_t(MemoryLayout<sockaddr_in>.size)
        let ok = withUnsafeMutablePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, len) } }
        if ok != 0 { return nil }
        _ = withUnsafeMutablePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(fd, $0, &len) } }
        return Int(UInt16(bigEndian: addr.sin_port))
    }

    func start() {
        stop()
        state = .starting
        guard let node = Engine.findNode() else {
            state = .failed("Node.js 24 or newer is required. Install it from nodejs.org or with Homebrew (brew install node), then reopen BrainOS.")
            return
        }
        guard let res = Bundle.main.resourceURL?.appendingPathComponent("brainos/bin/brain.js"), FileManager.default.fileExists(atPath: res.path) else {
            state = .failed("The BrainOS engine is missing from the app bundle. Reinstall the app.")
            return
        }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: node)
        p.arguments = [res.path, "start", "--no-open", "--port", String(Engine.freePort())]
        var env = ProcessInfo.processInfo.environment
        env["BRAINOS_PARENT_PID"] = String(ProcessInfo.processInfo.processIdentifier)
        env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:" + (env["PATH"] ?? "") // git for project analysis, ollama
        p.environment = env
        let out = Pipe(); p.standardOutput = out; p.standardError = out
        out.fileHandleForReading.readabilityHandler = { [weak self] h in
            guard let s = String(data: h.availableData, encoding: .utf8), !s.isEmpty else { return }
            Task { @MainActor in self?.consume(s) }
        }
        p.terminationHandler = { [weak self] proc in
            Task { @MainActor in self?.exited(code: proc.terminationStatus) }
        }
        do { try p.run(); process = p } catch { state = .failed("Could not start the engine: \(error.localizedDescription)") }
    }

    private func consume(_ s: String) {
        for line in s.split(separator: "\n").map(String.init) {
            log.append(line); if log.count > 300 { log.removeFirst(log.count - 300) }
            if let r = line.range(of: "BrainOS UI: "), let u = URL(string: String(line[r.upperBound...]).trimmingCharacters(in: .whitespaces)) {
                restarts = 0
                state = .running(u)
            }
        }
    }

    private func exited(code: Int32) {
        process = nil
        if case .failed = state { return }
        if restarts < 3 { restarts += 1; log.append("Engine exited (\(code)); restarting…"); start(); return }
        state = .failed("The BrainOS engine stopped (exit \(code)).\n\n" + log.suffix(12).joined(separator: "\n"))
    }

    func stop() {
        guard let p = process else { return }
        process = nil
        p.terminationHandler = nil
        p.terminate()
        let deadline = Date().addingTimeInterval(3)
        while p.isRunning && Date() < deadline { usleep(50_000) }
        if p.isRunning { kill(p.processIdentifier, SIGKILL) }
    }

    /// Authenticated call to the engine's local API (used by the menu bar).
    func api(_ path: String, method: String = "GET") async -> [String: Any]? {
        guard let base = baseURL, let token else { return nil }
        var r = URLRequest(url: base.appendingPathComponent(path)); r.httpMethod = method; r.timeoutInterval = 30
        r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        guard let (d, resp) = try? await URLSession.shared.data(for: r), (resp as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return (try? JSONSerialization.jsonObject(with: d)) as? [String: Any]
    }
}
