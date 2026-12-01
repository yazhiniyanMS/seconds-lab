package app.brainos.android.core

import org.bouncycastle.crypto.agreement.X25519Agreement
import org.bouncycastle.crypto.digests.SHA256Digest
import org.bouncycastle.crypto.generators.HKDFBytesGenerator
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import org.bouncycastle.crypto.params.Ed25519PublicKeyParameters
import org.bouncycastle.crypto.params.HKDFParameters
import org.bouncycastle.crypto.params.X25519PrivateKeyParameters
import org.bouncycastle.crypto.params.X25519PublicKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Byte-compatible port of the desktop sync crypto (src/sync/crypto.ts, docs/ENCRYPTION.md):
 * Ed25519 / X25519 keys as base64 DER (SPKI public, PKCS#8 private), HKDF-SHA256, AES-256-GCM as nonce|tag|ciphertext.
 * Uses BouncyCastle's lightweight API so behaviour is identical on every Android version and on the JVM (tests).
 */
object Crypto {
    private val rnd = SecureRandom()
    private fun hex(s: String) = s.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
    private val ED_SPKI = hex("302a300506032b6570032100")
    private val ED_PKCS8 = hex("302e020100300506032b657004220420")
    private val X_SPKI = hex("302a300506032b656e032100")
    private val X_PKCS8 = hex("302e020100300506032b656e04220420")

    fun b64(b: ByteArray): String = Base64.getEncoder().encodeToString(b)
    fun unb64(s: String): ByteArray = Base64.getDecoder().decode(s)
    fun b64url(b: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(b)
    fun unb64url(s: String): ByteArray = Base64.getUrlDecoder().decode(s)

    private fun raw(der: ByteArray, prefix: ByteArray, what: String): ByteArray {
        require(der.size == prefix.size + 32 && der.copyOfRange(0, prefix.size).contentEquals(prefix)) { "unexpected $what key encoding" }
        return der.copyOfRange(prefix.size, der.size)
    }

    data class KeyPair(val pub: String, val priv: String)

    fun newSigningKeys(): KeyPair {
        val k = Ed25519PrivateKeyParameters(rnd)
        return KeyPair(b64(ED_SPKI + k.generatePublicKey().encoded), b64(ED_PKCS8 + k.encoded))
    }
    fun newExchangeKeys(): KeyPair {
        val k = X25519PrivateKeyParameters(rnd)
        return KeyPair(b64(X_SPKI + k.generatePublicKey().encoded), b64(X_PKCS8 + k.encoded))
    }

    fun sign(privB64: String, data: ByteArray): String {
        val s = Ed25519Signer()
        s.init(true, Ed25519PrivateKeyParameters(raw(unb64(privB64), ED_PKCS8, "Ed25519 private"), 0))
        s.update(data, 0, data.size)
        return b64(s.generateSignature())
    }
    fun sign(privB64: String, data: String) = sign(privB64, data.toByteArray(Charsets.UTF_8))

    fun verify(pubB64: String, data: String, sigB64: String): Boolean = try {
        val v = Ed25519Signer()
        v.init(false, Ed25519PublicKeyParameters(raw(unb64(pubB64), ED_SPKI, "Ed25519 public"), 0))
        val d = data.toByteArray(Charsets.UTF_8)
        v.update(d, 0, d.size)
        v.verifySignature(unb64(sigB64))
    } catch (_: Exception) { false }

    fun hkdf(ikm: ByteArray, salt: ByteArray?, info: String, len: Int = 32): ByteArray {
        val g = HKDFBytesGenerator(SHA256Digest())
        g.init(HKDFParameters(ikm, salt, info.toByteArray(Charsets.UTF_8)))
        return ByteArray(len).also { g.generateBytes(it, 0, len) }
    }

    /** X25519 shared secret expanded with HKDF for one purpose (matches sharedKey in crypto.ts). */
    fun sharedKey(myPrivB64: String, theirPubB64: String, info: String): ByteArray {
        val a = X25519Agreement()
        a.init(X25519PrivateKeyParameters(raw(unb64(myPrivB64), X_PKCS8, "X25519 private"), 0))
        val out = ByteArray(32)
        a.calculateAgreement(X25519PublicKeyParameters(raw(unb64(theirPubB64), X_SPKI, "X25519 public"), 0), out, 0)
        return hkdf(out, ByteArray(0), info)
    }

    fun subkey(vaultKey: ByteArray, info: String) = hkdf(vaultKey, "brainos-sync-v1".toByteArray(), info)

    /** AES-256-GCM; output nonce(12) | tag(16) | ciphertext. AAD binds the box to its context. */
    fun seal(key: ByteArray, plaintext: ByteArray, aad: String): ByteArray {
        val iv = ByteArray(12).also { rnd.nextBytes(it) }
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
        c.updateAAD(aad.toByteArray(Charsets.UTF_8))
        val ctTag = c.doFinal(plaintext) // Java appends the tag
        val ct = ctTag.copyOfRange(0, ctTag.size - 16); val tag = ctTag.copyOfRange(ctTag.size - 16, ctTag.size)
        return iv + tag + ct
    }
    fun open(key: ByteArray, box: ByteArray, aad: String): ByteArray {
        require(box.size >= 28) { "ciphertext too short" }
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, box.copyOfRange(0, 12)))
        c.updateAAD(aad.toByteArray(Charsets.UTF_8))
        return try { c.doFinal(box.copyOfRange(28, box.size) + box.copyOfRange(12, 28)) }
        catch (e: Exception) { throw SecurityException("decryption failed (wrong key, tampered or replayed data)") }
    }

    fun sha256(b: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(b)
    fun sha256hex(b: ByteArray) = sha256(b).joinToString("") { "%02x".format(it) }
    fun sha256hex(s: String) = sha256hex(s.toByteArray(Charsets.UTF_8))

    /** Opaque blob id = HMAC(subkey("blob-id"), contentHash) so the relay cannot test guesses. */
    fun blobId(vaultKey: ByteArray, contentHash: String): String {
        val m = Mac.getInstance("HmacSHA256"); m.init(SecretKeySpec(subkey(vaultKey, "blob-id"), "HmacSHA256"))
        return m.doFinal(contentHash.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    }

    /** 6-digit confirmation code both devices show during pairing. */
    fun sas(shared: ByteArray): String {
        val d = MessageDigest.getInstance("SHA-256"); d.update(shared); d.update("sas".toByteArray())
        val h = d.digest()
        val n = ((h[0].toLong() and 0xff) shl 24) or ((h[1].toLong() and 0xff) shl 16) or ((h[2].toLong() and 0xff) shl 8) or (h[3].toLong() and 0xff)
        return (n % 1_000_000).toString().padStart(6, '0')
    }

    fun codeHash(code: String) = sha256hex("brainos-pair-v1:" + code.uppercase().replace(Regex("[^A-Z0-9]"), ""))
    fun randomHex(bytes: Int) = ByteArray(bytes).also { rnd.nextBytes(it) }.joinToString("") { "%02x".format(it) }
    fun enrollmentMessage(vaultId: String, id: String, signPub: String, kexPub: String) = "brainos-enroll\n$vaultId\n$id\n$signPub\n$kexPub"
}
