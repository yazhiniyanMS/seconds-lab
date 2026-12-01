package app.brainos.android.core

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files

/** The Kotlin port must reproduce the desktop implementation byte for byte (vectors from scripts/android-vectors.ts). */
class CryptoVectorsTest {
    private val v = JSONObject(String(javaClass.getResourceAsStream("/vectors.json")!!.readBytes()))
    private fun hex(b: ByteArray) = b.joinToString("") { "%02x".format(it) }

    @Test fun ed25519SignaturesMatchAndVerify() {
        val a = v.getJSONObject("a")
        assertEquals("deterministic Ed25519 signature equals Node's", v.getString("sig"), Crypto.sign(a.getString("signPriv"), v.getString("msg")))
        assertTrue(Crypto.verify(a.getString("signPub"), v.getString("msg"), v.getString("sig")))
        assertFalse(Crypto.verify(a.getString("signPub"), v.getString("msg") + "x", v.getString("sig")))
        assertFalse(Crypto.verify(v.getJSONObject("b").getString("signPub"), v.getString("msg"), v.getString("sig")))
    }

    @Test fun x25519SharedKeyAndSas() {
        val a = v.getJSONObject("a"); val b = v.getJSONObject("b")
        val s = Crypto.sharedKey(a.getString("kexPriv"), b.getString("kexPub"), "brainos-pair-sas")
        assertEquals(v.getString("shared_sas_hex"), hex(s))
        assertEquals(v.getString("shared_rev_hex"), hex(Crypto.sharedKey(b.getString("kexPriv"), a.getString("kexPub"), "brainos-pair-sas")))
        assertEquals(v.getString("sas"), Crypto.sas(s))
    }

    @Test fun subkeysBlobIdsAndCodeHash() {
        val vk = Crypto.unb64(v.getString("vault_key_b64"))
        assertEquals(v.getString("subkey_ops_hex"), hex(Crypto.subkey(vk, "ops")))
        assertEquals(v.getString("subkey_blobs_hex"), hex(Crypto.subkey(vk, "blobs")))
        assertEquals(v.getString("blob_id"), Crypto.blobId(vk, Crypto.sha256hex("hello")))
        assertEquals(v.getString("code_hash"), Crypto.codeHash("abcd-2345"))
    }

    @Test fun opensNodeSealedBoxesAndRejectsTampering() {
        val k = Crypto.subkey(Crypto.unb64(v.getString("vault_key_b64")), "ops")
        val box = Crypto.unb64(v.getString("box_b64"))
        assertEquals(v.getString("box_plain"), String(Crypto.open(k, box, v.getString("box_aad"))))
        val bad = box.copyOf().also { it[it.size - 1] = (it[it.size - 1].toInt() xor 1).toByte() }
        assertTrue(runCatching { Crypto.open(k, bad, v.getString("box_aad")) }.isFailure)
        assertTrue("AAD binds the context", runCatching { Crypto.open(k, box, "v_x:op:dev_a:2") }.isFailure)
        val mine = Crypto.seal(k, "round trip".toByteArray(), "aad")
        assertArrayEquals("round trip".toByteArray(), Crypto.open(k, mine, "aad"))
    }

    @Test fun enrollmentSignatureVerifies() {
        val e = v.getJSONObject("enroll"); val d = e.getJSONObject("dev")
        val m = Crypto.enrollmentMessage(e.getString("vault"), d.getString("id"), d.getString("sign_pub"), d.getString("kex_pub"))
        assertTrue(Crypto.verify(v.getJSONObject("a").getString("signPub"), m, e.getString("sig")))
    }

    @Test fun conflictNamesMatchDesktop() {
        val a = v.getJSONArray("conflict_names")
        for (i in 0 until a.length()) { val c = a.getJSONObject(i); assertEquals(c.getString("out"), conflictName(c.getString("p"), c.getString("at"), c.getString("d"))) }
    }

    @Test fun versionVectors() {
        assertEquals("ahead", compareVV(mapOf("a" to 2), mapOf("a" to 1)))
        assertEquals("concurrent", compareVV(mapOf("a" to 2), mapOf("b" to 1)))
        assertEquals("equal", compareVV(mapOf("a" to 1, "b" to 0), mapOf("a" to 1)))
        assertEquals(mapOf("a" to 2, "b" to 3), mergeVV(mapOf("a" to 2, "b" to 1), mapOf("b" to 3)))
    }

    @Test fun replicaRejectsUnsafePaths() {
        val dir = Files.createTempDirectory("rep").toFile()
        val r = Replica(java.io.File(dir, "vault"), dir, FileSecretStore(java.io.File(dir, "s")))
        for (p in listOf("../x", "/etc/passwd", "a//b", "a/../../b")) assertTrue(p, runCatching { r.file(p) }.isFailure)
        assertTrue(r.file("inbox/raw/a.md").path.endsWith("vault/inbox/raw/a.md"))
    }
}
