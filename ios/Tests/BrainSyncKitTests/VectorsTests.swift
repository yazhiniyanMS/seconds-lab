import XCTest
@testable import BrainSyncKit

/// The Swift port must interoperate with the desktop implementation (vectors from scripts/android-vectors.ts, shared with Android).
final class VectorsTests: XCTestCase {
    let v: [String: Any] = {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("android/app/src/test/resources/vectors.json")
        return try! JSONSerialization.jsonObject(with: Data(contentsOf: url)) as! [String: Any]
    }()
    func hex(_ d: Data) -> String { d.map { String(format: "%02x", $0) }.joined() }

    func testEd25519VerifiesNodeSignatureAndRoundTrips() throws {
        let a = v["a"] as! [String: String], msg = v["msg"] as! String
        XCTAssertTrue(BrainCrypto.verify(a["signPub"]!, msg, v["sig"] as! String), "verifies the desktop's signature")
        XCTAssertFalse(BrainCrypto.verify(a["signPub"]!, msg + "x", v["sig"] as! String))
        XCTAssertFalse(BrainCrypto.verify((v["b"] as! [String: String])["signPub"]!, msg, v["sig"] as! String))
        let mine = try BrainCrypto.sign(a["signPriv"]!, msg)
        XCTAssertTrue(BrainCrypto.verify(a["signPub"]!, msg, mine))
    }
    func testX25519SharedKeyAndSas() throws {
        let a = v["a"] as! [String: String], b = v["b"] as! [String: String]
        let s = try BrainCrypto.sharedKey(myPriv: a["kexPriv"]!, theirPub: b["kexPub"]!, info: "brainos-pair-sas")
        XCTAssertEqual(hex(s), v["shared_sas_hex"] as? String)
        XCTAssertEqual(hex(try BrainCrypto.sharedKey(myPriv: b["kexPriv"]!, theirPub: a["kexPub"]!, info: "brainos-pair-sas")), v["shared_rev_hex"] as? String)
        XCTAssertEqual(BrainCrypto.sas(s), v["sas"] as? String)
    }
    func testSubkeysBlobIdsAndCodeHash() {
        let vk = Data(base64Encoded: v["vault_key_b64"] as! String)!
        XCTAssertEqual(hex(BrainCrypto.subkey(vk, "ops")), v["subkey_ops_hex"] as? String)
        XCTAssertEqual(hex(BrainCrypto.subkey(vk, "blobs")), v["subkey_blobs_hex"] as? String)
        XCTAssertEqual(BrainCrypto.blobId(vk, BrainCrypto.sha256hex("hello")), v["blob_id"] as? String)
        XCTAssertEqual(BrainCrypto.codeHash("abcd-2345"), v["code_hash"] as? String)
    }
    func testOpensNodeSealedBoxesAndRejectsTampering() throws {
        let k = BrainCrypto.subkey(Data(base64Encoded: v["vault_key_b64"] as! String)!, "ops")
        let box = Data(base64Encoded: v["box_b64"] as! String)!, aad = v["box_aad"] as! String
        XCTAssertEqual(String(data: try BrainCrypto.open(k, box, aad: aad), encoding: .utf8), v["box_plain"] as? String)
        var bad = box; bad[bad.count - 1] ^= 1
        XCTAssertThrowsError(try BrainCrypto.open(k, bad, aad: aad))
        XCTAssertThrowsError(try BrainCrypto.open(k, box, aad: "v_x:op:dev_a:2"), "AAD binds the context")
        XCTAssertEqual(try BrainCrypto.open(k, try BrainCrypto.seal(k, Data("round trip".utf8), aad: "aad"), aad: "aad"), Data("round trip".utf8))
    }
    func testEnrollmentSignatureAndConflictNames() {
        let e = v["enroll"] as! [String: Any], d = e["dev"] as! [String: String]
        XCTAssertTrue(BrainCrypto.verify((v["a"] as! [String: String])["signPub"]!, BrainCrypto.enrollmentMessage(e["vault"] as! String, d["id"]!, d["sign_pub"]!, d["kex_pub"]!), e["sig"] as! String))
        for c in v["conflict_names"] as! [[String: String]] { XCTAssertEqual(conflictName(c["p"]!, at: c["at"]!, device: c["d"]!), c["out"]) }
    }
    func testVersionVectorsAndUnsafePaths() throws {
        XCTAssertEqual(compareVV(["a": 2], ["a": 1]), "ahead"); XCTAssertEqual(compareVV(["a": 2], ["b": 1]), "concurrent"); XCTAssertEqual(compareVV(["a": 1, "b": 0], ["a": 1]), "equal")
        XCTAssertEqual(mergeVV(["a": 2, "b": 1], ["b": 3]), ["a": 2, "b": 3])
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let r = Replica(root: dir.appendingPathComponent("vault"), stateDir: dir, secrets: FileSecretStore(dir: dir.appendingPathComponent("s")))
        for p in ["../x", "/etc/passwd", "a//b", "a/../../b"] { XCTAssertThrowsError(try r.file(p), p) }
        XCTAssertTrue(try r.file("inbox/raw/a.md").path.hasSuffix("vault/inbox/raw/a.md"))
    }
}
