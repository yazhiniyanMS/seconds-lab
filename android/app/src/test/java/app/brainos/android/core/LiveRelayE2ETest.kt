package app.brainos.android.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File

/**
 * Live interop with the desktop implementation, driven by scripts/android-e2e.ts (which plays the desktop and the relay).
 * Skipped unless that script wrote build/e2e/config.json.
 */
class LiveRelayE2ETest {
    private val dir = File("build/e2e")
    private val cfg = File(dir, "config.json").takeIf { it.exists() }?.let { JSONObject(it.readText()) }

    private fun replica() = Replica(File(dir, "phone/vault"), File(dir, "phone/state"), FileSecretStore(File(dir, "phone/secrets")))
    private fun manifest(root: File) = JSONObject().also { o -> root.walkTopDown().filter { it.isFile && !it.name.startsWith(".brain-tmp-") }.forEach { o.put(it.relativeTo(root).path, Crypto.sha256hex(it.readBytes())) } }

    @Test fun phase() {
        assumeTrue("run scripts/android-e2e.ts", cfg != null)
        val c = cfg!!
        val out = JSONObject()
        when (c.getInt("phase")) {
            1 -> {
                val r = replica()
                val p = r.beginJoin(c.getString("payload"), "JVM phone", "phone", "jvm-test")
                File(dir, "phone-sas.txt").writeText(p.sas) // the "user" compares this with the desktop's code
                val rep = r.completeJoin(p, pollMs = 200, timeoutMs = 60_000)
                assertTrue("initial sync errors: ${rep.errors}", rep.errors.isEmpty())
                assertTrue("vault content arrived", r.file("projects/atlas/STATUS.md").exists())
                out.put("applied", rep.applied).put("manifest", manifest(r.root))
                r.writeLocal("inbox/raw/2026-12-01-phone-capture.md", "# Captured on the phone\n\nDecision: test the Android client against the real relay.\n".toByteArray())
                val rep2 = r.syncNow()
                assertEquals(1, rep2.pushed)
            }
            2 -> {
                val r = replica() // new process: state, keys and cursor come from disk
                assertTrue(r.paired)
                val rep = r.syncNow()
                assertTrue("errors: ${rep.errors}", rep.errors.isEmpty())
                out.put("applied", rep.applied).put("edited", r.file(c.getString("edited_path")).readText()).put("manifest", manifest(r.root))
            }
        }
        File(dir, "result-${c.getInt("phase")}.json").writeText(out.toString())
    }
}
