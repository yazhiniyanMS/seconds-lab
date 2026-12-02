import Foundation
import CryptoKit

/// Byte-compatible port of the desktop sync crypto (src/sync/crypto.ts, docs/ENCRYPTION.md): Ed25519 / X25519 keys as
/// base64 DER (SPKI public, PKCS#8 private), HKDF-SHA256, AES-256-GCM as nonce | tag | ciphertext.
public enum BrainCrypto {
    static func hex(_ s: String) -> Data { var d = Data(); var i = s.startIndex; while i < s.endIndex { let j = s.index(i, offsetBy: 2); d.append(UInt8(s[i..<j], radix: 16)!); i = j }; return d }
    static let edSPKI = hex("302a300506032b6570032100"), edPKCS8 = hex("302e020100300506032b657004220420")
    static let xSPKI = hex("302a300506032b656e032100"), xPKCS8 = hex("302e020100300506032b656e04220420")

    public enum CryptoError: Error, LocalizedError {
        case badKey(String), decryption, tooShort
        public var errorDescription: String? { switch self { case .badKey(let w): return "unexpected \(w) key encoding"; case .decryption: return "decryption failed (wrong key, tampered or replayed data)"; case .tooShort: return "ciphertext too short" } }
    }
    static func raw(_ b64: String, _ prefix: Data, _ what: String) throws -> Data {
        guard let der = Data(base64Encoded: b64), der.count == prefix.count + 32, der.prefix(prefix.count) == prefix else { throw CryptoError.badKey(what) }
        return der.suffix(32)
    }
    public struct KeyPair { public let pub: String; public let priv: String }
    public static func newSigningKeys() -> KeyPair { let k = Curve25519.Signing.PrivateKey(); return KeyPair(pub: (edSPKI + k.publicKey.rawRepresentation).base64EncodedString(), priv: (edPKCS8 + k.rawRepresentation).base64EncodedString()) }
    public static func newExchangeKeys() -> KeyPair { let k = Curve25519.KeyAgreement.PrivateKey(); return KeyPair(pub: (xSPKI + k.publicKey.rawRepresentation).base64EncodedString(), priv: (xPKCS8 + k.rawRepresentation).base64EncodedString()) }

    public static func sign(_ privB64: String, _ data: String) throws -> String {
        let k = try Curve25519.Signing.PrivateKey(rawRepresentation: raw(privB64, edPKCS8, "Ed25519 private"))
        return try k.signature(for: Data(data.utf8)).base64EncodedString()
    }
    public static func verify(_ pubB64: String, _ data: String, _ sigB64: String) -> Bool {
        guard let pub = try? raw(pubB64, edSPKI, "Ed25519 public"), let k = try? Curve25519.Signing.PublicKey(rawRepresentation: pub), let sig = Data(base64Encoded: sigB64) else { return false }
        return k.isValidSignature(sig, for: Data(data.utf8))
    }
    public static func hkdf(_ ikm: Data, salt: Data, info: String) -> Data {
        HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: ikm), salt: salt, info: Data(info.utf8), outputByteCount: 32).withUnsafeBytes { Data($0) }
    }
    /// X25519 shared secret expanded with HKDF for one purpose (matches sharedKey in crypto.ts).
    public static func sharedKey(myPriv: String, theirPub: String, info: String) throws -> Data {
        let me = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: raw(myPriv, xPKCS8, "X25519 private"))
        let them = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: raw(theirPub, xSPKI, "X25519 public"))
        let secret = try me.sharedSecretFromKeyAgreement(with: them).withUnsafeBytes { Data($0) }
        return hkdf(secret, salt: Data(), info: info)
    }
    public static func subkey(_ vaultKey: Data, _ info: String) -> Data { hkdf(vaultKey, salt: Data("brainos-sync-v1".utf8), info: info) }

    public static func seal(_ key: Data, _ plain: Data, aad: String) throws -> Data {
        let box = try AES.GCM.seal(plain, using: SymmetricKey(data: key), authenticating: Data(aad.utf8))
        return Data(box.nonce) + box.tag + box.ciphertext
    }
    public static func open(_ key: Data, _ box: Data, aad: String) throws -> Data {
        guard box.count >= 28 else { throw CryptoError.tooShort }
        do {
            let b = box.startIndex
            let sb = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: box[b..<b+12]), ciphertext: box[(b+28)...], tag: box[(b+12)..<(b+28)])
            return try AES.GCM.open(sb, using: SymmetricKey(data: key), authenticating: Data(aad.utf8))
        } catch { throw CryptoError.decryption }
    }
    public static func sha256hex(_ d: Data) -> String { SHA256.hash(data: d).map { String(format: "%02x", $0) }.joined() }
    public static func sha256hex(_ s: String) -> String { sha256hex(Data(s.utf8)) }
    public static func blobId(_ vaultKey: Data, _ contentHash: String) -> String {
        HMAC<SHA256>.authenticationCode(for: Data(contentHash.utf8), using: SymmetricKey(data: subkey(vaultKey, "blob-id"))).map { String(format: "%02x", $0) }.joined()
    }
    /// 6-digit confirmation code both devices show during pairing.
    public static func sas(_ shared: Data) -> String {
        var h = SHA256(); h.update(data: shared); h.update(data: Data("sas".utf8))
        let d = Array(h.finalize()); let n = (UInt32(d[0]) << 24) | (UInt32(d[1]) << 16) | (UInt32(d[2]) << 8) | UInt32(d[3])
        return String(format: "%06d", n % 1_000_000)
    }
    public static func codeHash(_ code: String) -> String { sha256hex("brainos-pair-v1:" + code.uppercased().filter { $0.isLetter || $0.isNumber }) }
    public static func randomHex(_ n: Int) -> String { (0..<n).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined() }
    public static func enrollmentMessage(_ vault: String, _ id: String, _ signPub: String, _ kexPub: String) -> String { "brainos-enroll\n\(vault)\n\(id)\n\(signPub)\n\(kexPub)" }
    public static func b64url(_ d: Data) -> String { d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "") }
    public static func unb64url(_ s: String) -> Data { var t = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/"); while t.count % 4 != 0 { t += "=" }; return Data(base64Encoded: t) ?? Data() }
}
