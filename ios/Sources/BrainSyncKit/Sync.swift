import Foundation

/// Sync client for the BrainOS relay, protocol-compatible with the desktop (src/sync/engine.ts, pairing.ts) and the
/// Android client. The device keeps a replica of the vault as plain files and never edits existing vault files: it adds
/// captures (new files under inbox/raw) that the desktop turns into reviewable proposals.
public struct RelayError: Error, LocalizedError { public let status: Int; public let message: String; public var errorDescription: String? { message } }
public struct SyncFailure: Error, LocalizedError { public let message: String; public var errorDescription: String? { message } }

public protocol SecretStore: AnyObject { func get(_ name: String) -> Data?; @discardableResult func put(_ name: String, _ value: Data) -> Bool; func delete(_ name: String) }

public final class FileSecretStore: SecretStore {
    let dir: URL
    public init(dir: URL) { self.dir = dir; try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true) }
    public func get(_ name: String) -> Data? { try? Data(contentsOf: dir.appendingPathComponent(name)) }
    @discardableResult public func put(_ name: String, _ value: Data) -> Bool { (try? atomicWrite(dir.appendingPathComponent(name), value)) != nil }
    public func delete(_ name: String) { try? FileManager.default.removeItem(at: dir.appendingPathComponent(name)) }
}

public func atomicWrite(_ url: URL, _ data: Data) throws {
    try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    let tmp = url.deletingLastPathComponent().appendingPathComponent(".brain-tmp-\(url.lastPathComponent).\(BrainCrypto.randomHex(4))")
    try data.write(to: tmp, options: [.atomic])
    if FileManager.default.fileExists(atPath: url.path) { _ = try FileManager.default.replaceItemAt(url, withItemAt: tmp) } else { try FileManager.default.moveItem(at: tmp, to: url) }
}

public typealias VV = [String: Int]
public func compareVV(_ a: VV, _ b: VV) -> String {
    var ahead = false, behind = false
    for k in Set(a.keys).union(b.keys) { let x = a[k] ?? 0, y = b[k] ?? 0; if x > y { ahead = true }; if x < y { behind = true } }
    return ahead && behind ? "concurrent" : ahead ? "ahead" : behind ? "behind" : "equal"
}
public func mergeVV(_ a: VV, _ b: VV) -> VV { var o = a; for (k, v) in b { o[k] = max(o[k] ?? 0, v) }; return o }

/// Same name on every device: derived from the losing version's own timestamp and device.
public func conflictName(_ path: String, at: String, device: String) -> String {
    let ns = path as NSString, ext = ns.pathExtension.isEmpty ? "" : "." + ns.pathExtension, base = (ns.deletingPathExtension as NSString)
    let digits = String(at.filter { !"-:T".contains($0) }.prefix(14))
    let stamp = digits.count == 14 && digits.allSatisfy(\.isNumber) ? String(digits.prefix(8)) + "-" + String(digits.dropFirst(8)) : digits
    return "\(base).sync-conflict-\(stamp)-\(String(device.suffix(7)).uppercased())\(ext)"
}

typealias JSON = [String: Any]
func jsonData(_ o: Any) -> Data { (try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys])) ?? Data() }
func parseJSON(_ d: Data) -> JSON { ((try? JSONSerialization.jsonObject(with: d)) as? JSON) ?? [:] }
func vvOf(_ o: Any?) -> VV { ((o as? [String: Any]) ?? [:]).compactMapValues { ($0 as? NSNumber)?.intValue } }
func isoNow() -> String { let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return f.string(from: Date()) }

public final class RelayClient {
    let base: String, vaultId: String, deviceId: String, signPriv: String
    public init(base: String, vaultId: String, deviceId: String, signPriv: String) throws {
        self.base = base.hasSuffix("/") ? String(base.dropLast()) : base; self.vaultId = vaultId; self.deviceId = deviceId; self.signPriv = signPriv
        let host = URL(string: self.base)?.host ?? ""
        let local = host == "127.0.0.1" || host == "localhost" || host == "::1" || host.range(of: #"^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\."#, options: .regularExpression) != nil
        guard self.base.hasPrefix("https://") || (self.base.hasPrefix("http://") && local) else { throw SyncFailure(message: "Use https:// for relays outside this device or local network") }
    }
    func v(_ p: String) -> String { "/v1/vaults/\(vaultId)\(p)" }
    func authHeader(_ method: String, _ path: String, _ body: Data) throws -> String {
        let ts = Int64(Date().timeIntervalSince1970 * 1000), nonce = BrainCrypto.randomHex(12)
        let sig = try BrainCrypto.sign(signPriv, "\(method)\n\(path)\n\(ts)\n\(nonce)\n\(BrainCrypto.sha256hex(body))")
        return "BrainSig device=\(deviceId),ts=\(ts),nonce=\(nonce),sig=\(sig)"
    }
    /// Returns the response body, or nil for a HEAD that found nothing.
    @discardableResult func raw(_ method: String, _ path: String, body: Data = Data(), auth: Bool = true, contentType: String = "application/json") async throws -> Data? {
        guard let url = URL(string: base + path) else { throw SyncFailure(message: "bad relay URL") }
        var r = URLRequest(url: url); r.httpMethod = method; r.timeoutInterval = 30
        r.setValue(contentType, forHTTPHeaderField: "content-type")
        if auth { r.setValue(try authHeader(method, path, body), forHTTPHeaderField: "authorization") }
        if method != "GET" && method != "HEAD" { r.httpBody = body }
        let (data, resp): (Data, URLResponse)
        do { (data, resp) = try await URLSession.shared.data(for: r) } catch { throw RelayError(status: 0, message: "Relay unreachable: \(error.localizedDescription)") }
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if method == "HEAD" { if code == 404 { return nil }; if (200..<300).contains(code) { return Data() }; throw RelayError(status: code, message: "Relay \(code)") }
        guard (200..<300).contains(code) else { let j = parseJSON(data); throw RelayError(status: code, message: "Relay \(code): " + [j["error"] as? String, j["message"] as? String].compactMap { $0 }.joined(separator: ": ")) }
        return data
    }
    func json(_ method: String, _ path: String, _ body: JSON? = nil, auth: Bool = true) async throws -> JSON {
        parseJSON(try await raw(method, path, body: body.map(jsonData) ?? Data(), auth: auth) ?? Data())
    }
}

public struct SyncReport { public let pushed: Int, pulled: Int, applied: Int; public let conflicts: [String], errors: [String]; public let ms: Int }
public struct Identity { let deviceId: String, signPub: String, signPriv: String, kexPub: String, kexPriv: String }
public struct PendingJoin { public let relay: String, vaultId: String, vaultName: String, pairingId: String, sas: String; let ephPriv: String, peerEph: String }

/// One paired vault replica on this device.
public final class Replica {
    public let root: URL
    let stateURL: URL
    let secrets: SecretStore
    var meta: [String: String] = [:], files: [String: JSON] = [:], outbox: [JSON] = []

    public init(root: URL, stateDir: URL, secrets: SecretStore) {
        self.root = root; self.secrets = secrets; stateURL = stateDir.appendingPathComponent("sync-state.json")
        if let d = try? Data(contentsOf: stateURL) { let o = parseJSON(d); meta = (o["meta"] as? [String: String]) ?? [:]; files = (o["files"] as? [String: JSON]) ?? [:]; outbox = (o["outbox"] as? [JSON]) ?? [] }
    }
    func save() { try? atomicWrite(stateURL, jsonData(["meta": meta, "files": files, "outbox": outbox])) }
    public var paired: Bool { meta["vault_id"] != nil && secrets.get("vault-key") != nil }
    public var vaultId: String { meta["vault_id"] ?? "" }
    public var relay: String { meta["relay"] ?? "" }
    public var vaultName: String { meta["vault_name"] ?? "" }
    public var lastSync: String? { meta["last_sync"] }
    public var pending: Int { outbox.count }

    public func deviceId() throws -> String { try identity().deviceId }
    func identity() throws -> Identity {
        if let d = secrets.get("device-keys") { let o = parseJSON(d); return Identity(deviceId: o["device_id"] as! String, signPub: o["signPub"] as! String, signPriv: o["signPriv"] as! String, kexPub: o["kexPub"] as! String, kexPriv: o["kexPriv"] as! String) }
        let s = BrainCrypto.newSigningKeys(), x = BrainCrypto.newExchangeKeys()
        let alphabet = Array("0123456789abcdefghjkmnpqrstvwxyz")
        let id = "dev_" + (0..<20).map { _ in String(alphabet[Int.random(in: 0..<32)]) }.joined()
        guard secrets.put("device-keys", jsonData(["device_id": id, "signPub": s.pub, "signPriv": s.priv, "kexPub": x.pub, "kexPriv": x.priv] as JSON)) else { throw SyncFailure(message: "Could not store this device's keys securely (Keychain refused). Reinstall the app.") }
        return Identity(deviceId: id, signPub: s.pub, signPriv: s.priv, kexPub: x.pub, kexPriv: x.priv)
    }
    func vaultKey() throws -> Data { guard let k = secrets.get("vault-key") else { throw SyncFailure(message: "not paired") }; return k }
    func client() throws -> RelayClient { let k = try identity(); return try RelayClient(base: relay, vaultId: vaultId, deviceId: k.deviceId, signPriv: k.signPriv) }
    public func file(_ path: String) throws -> URL {
        guard !path.isEmpty, !path.hasPrefix("/"), !path.split(separator: "/", omittingEmptySubsequences: false).contains(where: { $0 == ".." || $0.isEmpty }) else { throw SyncFailure(message: "unsafe path: \(path)") }
        return root.appendingPathComponent(path)
    }

    // ---- Pairing (new device side)
    public func beginJoin(payload: String, name: String, type: String, os: String) async throws -> PendingJoin {
        guard let m = payload.trimmingCharacters(in: .whitespacesAndNewlines).range(of: #"^brainos-pair:v1:([\w-]+):([\w-]+):([\w-]*):([A-Z2-9]{8})$"#, options: .regularExpression) else { throw SyncFailure(message: "Not a BrainOS pairing code") }
        let parts = String(payload.trimmingCharacters(in: .whitespacesAndNewlines)[m]).split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        let relay = String(data: BrainCrypto.unb64url(parts[2]), encoding: .utf8) ?? "", vid = parts[3], vname = String(data: BrainCrypto.unb64url(parts[4]), encoding: .utf8).flatMap { $0.isEmpty ? nil : $0 } ?? "Vault", code = parts[5]
        let existing = (try? FileManager.default.contentsOfDirectory(atPath: root.path))?.filter { !$0.hasPrefix(".") } ?? []
        guard existing.isEmpty else { throw SyncFailure(message: "This device already holds a vault replica") }
        let k = try identity(), eph = BrainCrypto.newExchangeKeys()
        let c = try RelayClient(base: relay, vaultId: vid, deviceId: k.deviceId, signPriv: k.signPriv)
        let dev: JSON = ["id": k.deviceId, "sign_pub": k.signPub, "kex_pub": k.kexPub, "name": name, "type": type, "os": os]
        let j = try await c.json("POST", "/v1/pair/join", ["code_hash": BrainCrypto.codeHash(code), "device": dev, "eph_pub": eph.pub], auth: false)
        guard j["vault_id"] as? String == vid, let peer = j["eph_pub"] as? String, let pid = j["pairing_id"] as? String else { throw SyncFailure(message: "Pairing code belongs to a different vault") }
        return PendingJoin(relay: relay, vaultId: vid, vaultName: vname, pairingId: pid, sas: BrainCrypto.sas(try BrainCrypto.sharedKey(myPriv: eph.priv, theirPub: peer, info: "brainos-pair-sas")), ephPriv: eph.priv, peerEph: peer)
    }

    public func completeJoin(_ p: PendingJoin, pollSeconds: Double = 1.5, timeoutSeconds: Double = 600) async throws -> SyncReport {
        let k = try identity(), c = try RelayClient(base: p.relay, vaultId: p.vaultId, deviceId: k.deviceId, signPriv: k.signPriv)
        let deadline = Date().addingTimeInterval(timeoutSeconds)
        var res: JSON
        while true {
            do { res = try await c.json("POST", "/v1/pair/result/\(p.pairingId)", [:]) } catch let e as RelayError where e.status == 403 { throw SyncFailure(message: "Pairing was rejected on the other device") }
            if res["status"] as? String == "approved" { break }
            if Date() > deadline { throw SyncFailure(message: "Pairing was not approved in time") }
            try await Task.sleep(nanoseconds: UInt64(pollSeconds * 1e9))
        }
        let key = try BrainCrypto.sharedKey(myPriv: p.ephPriv, theirPub: p.peerEph, info: "brainos-pair-vault-key")
        let grant = parseJSON(try BrainCrypto.open(key, Data(base64Encoded: res["sealed_key"] as! String)!, aad: "pair:\(p.pairingId)"))
        guard secrets.put("vault-key", Data(base64Encoded: grant["vault_key"] as! String)!) else { throw SyncFailure(message: "Could not store the vault key securely (Keychain refused).") }
        meta["vault_id"] = p.vaultId; meta["vault_name"] = p.vaultName; meta["relay"] = p.relay; meta["recovery_pub"] = grant["recovery_pub"] as? String; save()
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try atomicWrite(file("system/vault.yaml"), Data("vault_id: \(p.vaultId)\nname: \(p.vaultName)\nformat_version: 1\ncreated: \(isoNow())\n".utf8))
        return try await syncNow()
    }

    /// Forget the vault on this device (local data only; revoke the device from a desktop to cut access).
    public func unpair() { try? FileManager.default.removeItem(at: root); try? FileManager.default.removeItem(at: stateURL); secrets.delete("vault-key"); meta = [:]; files = [:]; outbox = [] }

    // ---- Local changes
    public func writeLocal(_ path: String, _ content: Data) throws {
        let me = try identity().deviceId
        try atomicWrite(file(path), content)
        var vv = vvOf(files[path]?["vv"]); vv[me] = (vv[me] ?? 0) + 1
        try enqueue(path, hash: BrainCrypto.sha256hex(content), size: content.count, vv: vv, deleted: false)
    }
    func enqueue(_ path: String, hash: String?, size: Int, vv: VV, deleted: Bool) throws {
        let me = try identity().deviceId, seq = (Int(meta["seq"] ?? "0") ?? 0) + 1; meta["seq"] = String(seq)
        let at = isoNow(), h: Any = hash ?? NSNull()
        files[path] = ["hash": h, "size": size, "vv": vv, "deleted": deleted, "at": at, "device": me]
        outbox.append(["op_id": "\(me):\(seq)", "device": me, "seq": seq, "path": path, "hash": h, "size": size, "vv": vv, "deleted": deleted, "at": at])
        save()
    }

    // ---- Push / pull
    @discardableResult public func push(_ c: RelayClient? = nil) async throws -> Int {
        guard !outbox.isEmpty else { return 0 }
        let c = try c ?? client(), key = try vaultKey(), opsKey = BrainCrypto.subkey(key, "ops"), blobKey = BrainCrypto.subkey(key, "blobs"), k = try identity()
        var batch: [JSON] = [], sent: [String] = []
        for op in outbox {
            let path = op["path"] as! String, deleted = op["deleted"] as? Bool ?? false, opId = op["op_id"] as! String
            if !deleted {
                let buf = (try? Data(contentsOf: file(path))) ?? Data(), hash = op["hash"] as! String
                if BrainCrypto.sha256hex(buf) != hash { sent.append(opId); continue } // superseded by a newer op
                let id = BrainCrypto.blobId(key, hash)
                if try await c.raw("HEAD", c.v("/blobs/\(id)")) == nil { try await c.raw("PUT", c.v("/blobs/\(id)"), body: BrainCrypto.seal(blobKey, buf, aad: "\(vaultId):blob:\(hash)"), contentType: "application/octet-stream") }
            }
            let m: JSON = ["path": path, "hash": op["hash"] ?? NSNull(), "size": op["size"] ?? 0, "vv": op["vv"] ?? [:], "deleted": deleted, "at": op["at"] ?? "", "device": op["device"] ?? "", "seq": op["seq"] ?? 0]
            let sealed = try BrainCrypto.seal(opsKey, jsonData(m), aad: "\(vaultId):op:\(opId)").base64EncodedString()
            batch.append(["op_id": opId, "device": op["device"] ?? "", "seq": op["seq"] ?? 0, "sealed": sealed, "sig": try BrainCrypto.sign(k.signPriv, "\(opId)\n\(sealed)")]); sent.append(opId)
        }
        if !batch.isEmpty { _ = try await c.json("POST", c.v("/ops"), ["ops": batch]) }
        outbox.removeAll { sent.contains($0["op_id"] as! String) }; save()
        return batch.count
    }

    /// Signing key of a device if its enrollment chain verifies back to the vault's recovery authority.
    func signerKey(_ id: String, _ cache: inout [String: String?], _ devices: [JSON], depth: Int = 0) -> String? {
        if let c = cache[id] { return c }
        guard depth <= 8, let d = devices.first(where: { $0["id"] as? String == id }) else { return nil }
        var ok = false
        if (d["revoked"] as? NSNumber)?.intValue ?? 0 == 0 {
            let by = d["enrolled_by"] as? String ?? ""
            let author: String? = by == "recovery" ? meta["recovery_pub"] : (!by.isEmpty && by != id ? signerKey(by, &cache, devices, depth: depth + 1) : nil)
            if let a = author { ok = BrainCrypto.verify(a, BrainCrypto.enrollmentMessage(vaultId, id, d["sign_pub"] as? String ?? "", d["kex_pub"] as? String ?? ""), d["enrollment_sig"] as? String ?? "") }
        }
        let r = ok ? d["sign_pub"] as? String : nil
        cache[id] = .some(r); return r
    }

    public func pull(_ c: RelayClient? = nil) async throws -> (pulled: Int, applied: Int, conflicts: [String], errors: [String]) {
        let c = try c ?? client(), key = try vaultKey(), opsKey = BrainCrypto.subkey(key, "ops"), blobKey = BrainCrypto.subkey(key, "blobs"), me = try identity().deviceId
        var cache: [String: String?] = [:], devices: [JSON]? = nil
        var after = Int64(meta["cursor"] ?? "0") ?? 0, pulled = 0, applied = 0
        var conflicts: [String] = [], errors: [String] = []
        while true {
            let ops = try await c.json("GET", c.v("/ops?after=\(after)&limit=200"))["ops"] as? [JSON] ?? []
            if ops.isEmpty { break }
            for o in ops {
                pulled += 1
                let opId = o["op_id"] as! String, device = o["device"] as! String
                if device != me {
                    if devices == nil { devices = try await c.json("GET", c.v("/devices"))["devices"] as? [JSON] ?? [] }
                    let sealed = o["sealed"] as! String
                    if let pub = signerKey(device, &cache, devices!), BrainCrypto.verify(pub, "\(opId)\n\(sealed)", o["sig"] as? String ?? "") {
                        do {
                            let m = parseJSON(try BrainCrypto.open(opsKey, Data(base64Encoded: sealed)!, aad: "\(vaultId):op:\(opId)"))
                            guard m["device"] as? String == device, "\(device):\((m["seq"] as? NSNumber)?.intValue ?? -1)" == opId else { errors.append("rejected \(opId): device mismatch"); after = (o["rseq"] as! NSNumber).int64Value; continue }
                            var content: Data? = nil
                            if !(m["deleted"] as? Bool ?? false), let hash = m["hash"] as? String {
                                guard let box = try await c.raw("GET", c.v("/blobs/\(BrainCrypto.blobId(key, hash))")) else { throw SyncFailure(message: "missing blob for \(opId)") }
                                content = try BrainCrypto.open(blobKey, box, aad: "\(vaultId):blob:\(hash)")
                                guard BrainCrypto.sha256hex(content!) == hash else { throw SyncFailure(message: "content hash mismatch for \(opId)") }
                            }
                            switch try apply(m, content) { case "conflict": conflicts.append(m["path"] as! String); applied += 1; case "ignored": break; default: applied += 1 }
                        } catch let e as BrainCrypto.CryptoError { errors.append("rejected \(opId): \(e.localizedDescription)") }
                    } else { errors.append("rejected \(opId): unknown, revoked or invalid signature") }
                }
                after = (o["rseq"] as! NSNumber).int64Value; meta["cursor"] = String(after); save() // resumable checkpoint
            }
            if ops.count < 200 { break }
        }
        return (pulled, applied, conflicts, errors)
    }

    /// Apply one remote version (same rules as the desktop engine; never loses data).
    func apply(_ m: JSON, _ content: Data?) throws -> String {
        let path = m["path"] as! String, f = try file(path), cur = files[path]
        let local = vvOf(cur?["vv"]), remote = vvOf(m["vv"]), deleted = m["deleted"] as? Bool ?? false, hash = m["hash"] as? String
        func write(_ vv: VV) throws {
            if deleted { try? FileManager.default.removeItem(at: f) } else { try atomicWrite(f, content!) }
            files[path] = ["hash": hash ?? NSNull(), "size": (m["size"] as? NSNumber)?.intValue ?? 0, "vv": vv, "deleted": deleted, "at": m["at"] ?? "", "device": m["device"] ?? ""]
        }
        switch compareVV(remote, local) { case "equal", "behind": return "ignored"; case "ahead": try write(remote); return "applied"; default: break }
        let curDeleted = cur == nil || (cur?["deleted"] as? Bool ?? false), curHash = curDeleted ? nil : cur?["hash"] as? String
        let merged = mergeVV(local, remote), exists = FileManager.default.fileExists(atPath: f.path)
        if curHash == hash { files[path]?["vv"] = merged; return "merged" }
        if deleted { if exists, let ch = curHash { var v = merged; let me = try identity().deviceId; v[me] = (v[me] ?? 0) + 1; try enqueue(path, hash: ch, size: (try? Data(contentsOf: f).count) ?? 0, vv: v, deleted: false) }; return "conflict" }
        if curHash == nil || !exists { try write(remote); return "applied" }
        let remoteWins = hash! > curHash!
        let loser = remoteWins ? try Data(contentsOf: f) : content!
        let loserAt = remoteWins ? (cur?["at"] as? String ?? isoNow()) : (m["at"] as? String ?? isoNow())
        let myDevice = try identity().deviceId
        let loserDev = remoteWins ? (cur?["device"] as? String ?? myDevice) : (m["device"] as? String ?? "")
        let copy = conflictName(path, at: loserAt, device: loserDev)
        if !FileManager.default.fileExists(atPath: try file(copy).path) { try writeLocal(copy, loser) }
        if remoteWins { try write(merged) } else { try enqueue(path, hash: curHash, size: (try? Data(contentsOf: f).count) ?? 0, vv: merged, deleted: false) }
        return "conflict"
    }

    @discardableResult public func syncNow() async throws -> SyncReport {
        let t0 = Date(), c = try client()
        let p1 = try await push(c), r = try await pull(c), p2 = try await push(c)
        meta["last_sync"] = isoNow(); save()
        return SyncReport(pushed: p1 + p2, pulled: r.pulled, applied: r.applied, conflicts: r.conflicts, errors: r.errors, ms: Int(Date().timeIntervalSince(t0) * 1000))
    }
}
