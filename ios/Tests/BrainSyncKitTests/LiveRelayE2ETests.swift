import XCTest
@testable import BrainSyncKit

/// Live interop with the desktop, driven by scripts/android-e2e.ts ios (it plays the desktop and the relay).
/// Skipped unless that script wrote .build/e2e/config.json.
final class LiveRelayE2ETests: XCTestCase {
    func testPhase() async throws {
        let dir = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent(".build/e2e")
        let cfgURL = dir.appendingPathComponent("config.json")
        try XCTSkipUnless(FileManager.default.fileExists(atPath: cfgURL.path), "run: node scripts/android-e2e.ts ios")
        let cfg = try JSONSerialization.jsonObject(with: Data(contentsOf: cfgURL)) as! [String: Any], phase = cfg["phase"] as! Int
        let phone = dir.appendingPathComponent("phone")
        func replica() -> Replica { Replica(root: phone.appendingPathComponent("vault"), stateDir: phone.appendingPathComponent("state"), secrets: FileSecretStore(dir: phone.appendingPathComponent("secrets"))) }
        func manifest(_ root: URL) throws -> [String: String] {
            var o: [String: String] = [:]
            for case let f as URL in FileManager.default.enumerator(at: root, includingPropertiesForKeys: [.isRegularFileKey])! where (try? f.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true && !f.lastPathComponent.hasPrefix(".brain-tmp-") {
                o[String(f.path.dropFirst(root.path.count + 1))] = BrainCrypto.sha256hex(try Data(contentsOf: f))
            }
            return o
        }
        var out: [String: Any] = [:]
        let r = replica()
        if phase == 1 {
            let p = try await r.beginJoin(payload: cfg["payload"] as! String, name: "Swift phone", type: "phone", os: "swift-test")
            try p.sas.write(to: dir.appendingPathComponent("phone-sas.txt"), atomically: true, encoding: .utf8) // the "user" compares this with the desktop's code
            let rep = try await r.completeJoin(p, pollSeconds: 0.2, timeoutSeconds: 60)
            XCTAssertTrue(rep.errors.isEmpty, "initial sync errors: \(rep.errors)")
            XCTAssertTrue(FileManager.default.fileExists(atPath: try r.file("projects/atlas/STATUS.md").path))
            out["applied"] = rep.applied; out["manifest"] = try manifest(r.root)
            try r.writeLocal("inbox/raw/2026-12-01-phone-capture.md", Data("# Captured on the phone\n\nDecision: test the Android client against the real relay.\n".utf8))
            let pushed = try await r.syncNow().pushed
            XCTAssertEqual(pushed, 1)
        } else {
            XCTAssertTrue(r.paired)
            let rep = try await r.syncNow()
            XCTAssertTrue(rep.errors.isEmpty, "errors: \(rep.errors)")
            out["applied"] = rep.applied; out["edited"] = try String(contentsOf: r.file(cfg["edited_path"] as! String), encoding: .utf8); out["manifest"] = try manifest(r.root)
        }
        try JSONSerialization.data(withJSONObject: out).write(to: dir.appendingPathComponent("result-\(phase).json"))
    }
}
