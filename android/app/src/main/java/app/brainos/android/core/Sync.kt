package app.brainos.android.core

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.time.Instant

/**
 * Sync client for the BrainOS relay, protocol-compatible with the desktop (src/sync/engine.ts, pairing.ts,
 * docs/SYNC_ARCHITECTURE.md). The phone keeps a replica of the vault as plain files. It never edits existing vault
 * files: it adds captures (new files under inbox/raw) that the desktop turns into reviewable proposals.
 */

class RelayError(val status: Int, message: String) : IOException(message)

/** Secrets (device keys, vault key). The Android implementation wraps them with an Android Keystore key. */
interface SecretStore { fun get(name: String): ByteArray?; fun put(name: String, value: ByteArray); fun delete(name: String) }

class FileSecretStore(private val dir: File) : SecretStore {
    init { dir.mkdirs() }
    override fun get(name: String) = File(dir, name).takeIf { it.exists() }?.readBytes()
    override fun put(name: String, value: ByteArray) = atomicWrite(File(dir, name), value)
    override fun delete(name: String) { File(dir, name).delete() }
}

fun atomicWrite(f: File, data: ByteArray) {
    f.parentFile?.mkdirs()
    val tmp = File(f.parentFile, ".brain-tmp-${f.name}.${Crypto.randomHex(4)}")
    tmp.outputStream().use { it.write(data); it.fd.sync() }
    if (!tmp.renameTo(f)) { f.delete(); check(tmp.renameTo(f)) { "rename failed for $f" } }
}

typealias VV = Map<String, Int>
fun compareVV(a: VV, b: VV): String {
    var ahead = false; var behind = false
    for (k in a.keys + b.keys) { val x = a[k] ?: 0; val y = b[k] ?: 0; if (x > y) ahead = true; if (x < y) behind = true }
    return if (ahead && behind) "concurrent" else if (ahead) "ahead" else if (behind) "behind" else "equal"
}
fun mergeVV(a: VV, b: VV): VV = (a.keys + b.keys).associateWith { maxOf(a[it] ?: 0, b[it] ?: 0) }
private fun vvJson(v: VV) = JSONObject().also { o -> v.toSortedMap().forEach { (k, n) -> o.put(k, n) } }
private fun vvOf(o: JSONObject): VV = o.keys().asSequence().associateWith { o.getInt(it) }

/** Same name on every device: derived from the losing version's own timestamp and device. */
fun conflictName(path: String, at: String, device: String): String {
    val dot = path.lastIndexOf('.').takeIf { it > path.lastIndexOf('/') } ?: path.length
    val digits = at.replace(Regex("[-:T]"), "").take(14)
    val stamp = if (digits.length == 14 && digits.all { it.isDigit() }) digits.substring(0, 8) + "-" + digits.substring(8) else digits
    return path.substring(0, dot) + ".sync-conflict-$stamp-${device.takeLast(7).uppercase()}" + path.substring(dot)
}

class RelayClient(base: String, private val vaultId: String, private val deviceId: String, private val signPriv: String) {
    val url = base.trimEnd('/')
    init {
        val h = URI(url).host ?: ""
        val local = h == "127.0.0.1" || h == "localhost" || h == "[::1]" || h == "::1" || Regex("^(10|192\\.168|172\\.(1[6-9]|2\\d|3[01]))\\.").containsMatchIn(h)
        require(url.startsWith("https://") || (url.startsWith("http://") && local)) { "Use https:// for relays outside this device or local network" }
    }
    fun v(path: String) = "/v1/vaults/$vaultId$path"

    private fun authHeader(method: String, path: String, body: ByteArray): String {
        val ts = System.currentTimeMillis(); val nonce = Crypto.randomHex(12)
        val sig = Crypto.sign(signPriv, "$method\n$path\n$ts\n$nonce\n${Crypto.sha256hex(body)}")
        return "BrainSig device=$deviceId,ts=$ts,nonce=$nonce,sig=$sig"
    }

    /** Returns the body bytes, or null for a HEAD that found nothing. */
    fun raw(method: String, path: String, body: ByteArray = ByteArray(0), auth: Boolean = true, contentType: String = "application/json"): ByteArray? {
        val c = URI(url + path).toURL().openConnection() as HttpURLConnection
        try {
            c.requestMethod = method; c.connectTimeout = 15_000; c.readTimeout = 30_000
            c.setRequestProperty("content-type", contentType)
            if (auth) c.setRequestProperty("authorization", authHeader(method, path, body))
            if (method != "GET" && method != "HEAD") { c.doOutput = true; c.setFixedLengthStreamingMode(body.size); c.outputStream.use { it.write(body) } }
            val code = try { c.responseCode } catch (e: IOException) { throw RelayError(0, "Relay unreachable: ${e.message}") }
            if (method == "HEAD") return if (code == 404) null else if (code in 200..299) ByteArray(0) else throw RelayError(code, "Relay $code")
            if (code !in 200..299) {
                val msg = try { JSONObject(c.errorStream.readBytes().toString(Charsets.UTF_8)).let { listOf(it.optString("error"), it.optString("message")).filter { s -> s.isNotEmpty() }.joinToString(": ") } } catch (_: Exception) { "" }
                throw RelayError(code, "Relay $code: $msg")
            }
            return c.inputStream.use { it.readBytes() }
        } finally { c.disconnect() }
    }
    fun json(method: String, path: String, body: JSONObject? = null, auth: Boolean = true): JSONObject =
        JSONObject(raw(method, path, (body?.toString() ?: "").toByteArray(), auth)!!.toString(Charsets.UTF_8))
}

/** Device-local sync bookkeeping (meta, per-file state, outbox), persisted atomically as one JSON file. */
class SyncState(private val file: File) {
    val meta = mutableMapOf<String, String>()
    val files = mutableMapOf<String, JSONObject>()      // path -> {hash,size,vv,deleted}
    val outbox = mutableListOf<JSONObject>()             // pending local ops
    init {
        if (file.exists()) {
            val o = JSONObject(file.readText())
            o.optJSONObject("meta")?.let { m -> m.keys().forEach { meta[it] = m.getString(it) } }
            o.optJSONObject("files")?.let { m -> m.keys().forEach { files[it] = m.getJSONObject(it) } }
            o.optJSONArray("outbox")?.let { a -> for (i in 0 until a.length()) outbox += a.getJSONObject(i) }
        }
    }
    fun save() = atomicWrite(file, JSONObject().put("meta", JSONObject(meta as Map<*, *>)).put("files", JSONObject(files as Map<*, *>)).put("outbox", JSONArray(outbox)).toString().toByteArray())
}

data class Identity(val deviceId: String, val signPub: String, val signPriv: String, val kexPub: String, val kexPriv: String)

data class SyncReport(val pushed: Int, val pulled: Int, val applied: Int, val conflicts: List<String>, val errors: List<String>, val ms: Long)

/** One paired vault replica on this device. */
class Replica(val root: File, private val stateDir: File, private val secrets: SecretStore) {
    val state = SyncState(File(stateDir, "sync-state.json"))
    val vaultId get() = state.meta["vault_id"] ?: error("not paired")
    val relay get() = state.meta["relay"] ?: error("not paired")
    val paired get() = state.meta["vault_id"] != null && secrets.get("vault-key") != null

    fun identity(): Identity {
        secrets.get("device-keys")?.let { val o = JSONObject(it.toString(Charsets.UTF_8)); return Identity(o.getString("device_id"), o.getString("signPub"), o.getString("signPriv"), o.getString("kexPub"), o.getString("kexPriv")) }
        val s = Crypto.newSigningKeys(); val x = Crypto.newExchangeKeys()
        val alphabet = "0123456789abcdefghjkmnpqrstvwxyz"
        val id = "dev_" + Crypto.randomHex(16).chunked(2).joinToString("") { alphabet[it.toInt(16) % 32].toString() }
        val o = JSONObject().put("device_id", id).put("signPub", s.pub).put("signPriv", s.priv).put("kexPub", x.pub).put("kexPriv", x.priv)
        secrets.put("device-keys", o.toString().toByteArray())
        return identity()
    }
    private fun vaultKey() = secrets.get("vault-key") ?: error("not paired")
    fun client(): RelayClient { val k = identity(); return RelayClient(relay, vaultId, k.deviceId, k.signPriv) }

    fun file(path: String): File {
        require(path.isNotEmpty() && !path.startsWith("/") && path.split('/').none { it == ".." || it.isEmpty() }) { "unsafe path: $path" }
        return File(root, path)
    }

    // ---------------- Pairing (new device side) ----------------
    data class PendingJoin(val relay: String, val vaultId: String, val vaultName: String, val pairingId: String, val sas: String, val ephPriv: String, val peerEph: String)

    /** Step 1: announce this device on the relay. Show `sas` to the user; they compare it with the other device. */
    fun beginJoin(payload: String, name: String, type: String, os: String): PendingJoin {
        val m = Regex("^brainos-pair:v1:([\\w-]+):([\\w-]+):([\\w-]*):([A-Z2-9]{8})$").find(payload.trim()) ?: throw IllegalArgumentException("Not a BrainOS pairing code")
        val (relayB64, vid, nameB64, code) = m.destructured
        val relay = String(Crypto.unb64url(relayB64)); val vaultName = String(Crypto.unb64url(nameB64)).ifEmpty { "Vault" }
        require(root.listFiles().orEmpty().none { !it.name.startsWith(".") }) { "This device already holds a vault replica" }
        val k = identity(); val eph = Crypto.newExchangeKeys()
        val c = RelayClient(relay, vid, k.deviceId, k.signPriv)
        val dev = JSONObject().put("id", k.deviceId).put("sign_pub", k.signPub).put("kex_pub", k.kexPub).put("name", name).put("type", type).put("os", os)
        val j = c.json("POST", "/v1/pair/join", JSONObject().put("code_hash", Crypto.codeHash(code)).put("device", dev).put("eph_pub", eph.pub), auth = false)
        require(j.getString("vault_id") == vid) { "Pairing code belongs to a different vault" }
        val peer = j.getString("eph_pub")
        return PendingJoin(relay, vid, vaultName, j.getString("pairing_id"), Crypto.sas(Crypto.sharedKey(eph.priv, peer, "brainos-pair-sas")), eph.priv, peer)
    }

    /** Step 2 (after the user confirmed matching codes): poll until approved, store the vault key, first pull. */
    fun completeJoin(p: PendingJoin, pollMs: Long = 1500, timeoutMs: Long = 10 * 60_000L): SyncReport {
        val k = identity(); val c = RelayClient(p.relay, p.vaultId, k.deviceId, k.signPriv)
        val deadline = System.currentTimeMillis() + timeoutMs
        var res: JSONObject
        while (true) {
            res = c.json("POST", "/v1/pair/result/${p.pairingId}", JSONObject())
            if (res.optString("status") == "approved") break
            if (res.optString("status") == "rejected") throw SecurityException("Pairing was rejected on the other device")
            if (System.currentTimeMillis() > deadline) throw IllegalStateException("Pairing was not approved in time")
            Thread.sleep(pollMs)
        }
        val grant = JSONObject(String(Crypto.open(Crypto.sharedKey(p.ephPriv, p.peerEph, "brainos-pair-vault-key"), Crypto.unb64(res.getString("sealed_key")), "pair:${p.pairingId}")))
        secrets.put("vault-key", Crypto.unb64(grant.getString("vault_key")))
        state.meta["vault_id"] = p.vaultId; state.meta["vault_name"] = p.vaultName; state.meta["relay"] = p.relay; state.meta["recovery_pub"] = grant.getString("recovery_pub")
        state.save()
        root.mkdirs()
        atomicWrite(file("system/vault.yaml"), "vault_id: ${p.vaultId}\nname: ${p.vaultName}\nformat_version: 1\ncreated: ${Instant.now()}\n".toByteArray())
        return syncNow()
    }

    /** Forget the vault on this device (local data only; revoke the device from a desktop to cut access). */
    fun unpair() { root.deleteRecursively(); File(stateDir, "sync-state.json").delete(); secrets.delete("vault-key"); state.meta.clear(); state.files.clear(); state.outbox.clear() }

    // ---------------- Local changes ----------------
    /** Write a new or changed file on this device and queue it for upload. */
    fun writeLocal(path: String, content: ByteArray) {
        val me = identity().deviceId
        atomicWrite(file(path), content)
        val cur = state.files[path]
        val vv = (cur?.optJSONObject("vv")?.let { vvOf(it) } ?: emptyMap()).toMutableMap()
        vv[me] = (vv[me] ?: 0) + 1
        enqueue(path, Crypto.sha256hex(content), content.size, vv, false)
    }
    private fun enqueue(path: String, hash: String?, size: Int, vv: VV, deleted: Boolean) {
        val me = identity().deviceId
        val seq = (state.meta["seq"]?.toInt() ?: 0) + 1; state.meta["seq"] = seq.toString()
        val at = Instant.now().toString()
        state.files[path] = JSONObject().put("hash", hash ?: JSONObject.NULL).put("size", size).put("vv", vvJson(vv)).put("deleted", deleted).put("at", at).put("device", me)
        state.outbox += JSONObject().put("op_id", "$me:$seq").put("device", me).put("seq", seq).put("path", path).put("hash", hash ?: JSONObject.NULL)
            .put("size", size).put("vv", vvJson(vv)).put("deleted", deleted).put("at", at)
        state.save()
    }

    // ---------------- Push / pull ----------------
    fun push(c: RelayClient = client()): Int {
        if (state.outbox.isEmpty()) return 0
        val key = vaultKey(); val opsKey = Crypto.subkey(key, "ops"); val blobKey = Crypto.subkey(key, "blobs")
        val k = identity(); val batch = JSONArray(); val sent = mutableListOf<JSONObject>()
        for (op in state.outbox.toList()) {
            val path = op.getString("path")
            val deleted = op.getBoolean("deleted")
            if (!deleted) {
                val f = file(path); val buf = if (f.exists()) f.readBytes() else ByteArray(0)
                if (Crypto.sha256hex(buf) != op.getString("hash")) { state.outbox.remove(op); continue } // superseded by a newer op
                val id = Crypto.blobId(key, op.getString("hash"))
                if (c.raw("HEAD", c.v("/blobs/$id")) == null) c.raw("PUT", c.v("/blobs/$id"), Crypto.seal(blobKey, buf, "$vaultId:blob:${op.getString("hash")}"), contentType = "application/octet-stream")
            }
            val meta = JSONObject().put("path", path).put("hash", op.get("hash")).put("size", op.getInt("size")).put("vv", op.getJSONObject("vv"))
                .put("deleted", deleted).put("at", op.getString("at")).put("device", op.getString("device")).put("seq", op.getInt("seq"))
            val opId = op.getString("op_id")
            val sealed = Crypto.b64(Crypto.seal(opsKey, meta.toString().toByteArray(), "$vaultId:op:$opId"))
            batch.put(JSONObject().put("op_id", opId).put("device", op.getString("device")).put("seq", op.getInt("seq")).put("sealed", sealed).put("sig", Crypto.sign(k.signPriv, "$opId\n$sealed")))
            sent += op
        }
        if (batch.length() > 0) c.json("POST", c.v("/ops"), JSONObject().put("ops", batch))
        state.outbox.removeAll(sent); state.save()
        return sent.size
    }

    /** Signing key of a device if its enrollment chain verifies back to the vault's recovery authority. */
    private fun signerKey(c: RelayClient, deviceId: String, cache: MutableMap<String, String?>, devices: Lazy<JSONArray>, depth: Int = 0): String? {
        cache[deviceId]?.let { return it }
        if (cache.containsKey(deviceId) || depth > 8) return null
        var d: JSONObject? = null
        for (i in 0 until devices.value.length()) if (devices.value.getJSONObject(i).getString("id") == deviceId) d = devices.value.getJSONObject(i)
        var ok = false
        if (d != null && !d.optBoolean("revoked") && d.optInt("revoked", 0) == 0) {
            val by = d.optString("enrolled_by")
            val author = if (by == "recovery") state.meta["recovery_pub"] else if (by.isNotEmpty() && by != deviceId) signerKey(c, by, cache, devices, depth + 1) else null
            ok = author != null && Crypto.verify(author, Crypto.enrollmentMessage(vaultId, d.getString("id"), d.getString("sign_pub"), d.getString("kex_pub")), d.optString("enrollment_sig"))
        }
        val r = if (ok) d!!.getString("sign_pub") else null
        cache[deviceId] = r
        return r
    }

    fun pull(c: RelayClient = client()): Triple<Int, Int, Pair<List<String>, List<String>>> {
        val key = vaultKey(); val opsKey = Crypto.subkey(key, "ops"); val blobKey = Crypto.subkey(key, "blobs")
        val me = identity().deviceId
        val cache = mutableMapOf<String, String?>()
        val devices = lazy { c.json("GET", c.v("/devices")).getJSONArray("devices") }
        var after = state.meta["cursor"]?.toLong() ?: 0L
        var pulled = 0; var applied = 0
        val conflicts = mutableListOf<String>(); val errors = mutableListOf<String>()
        while (true) {
            val ops = c.json("GET", c.v("/ops?after=$after&limit=200")).getJSONArray("ops")
            if (ops.length() == 0) break
            for (i in 0 until ops.length()) {
                val o = ops.getJSONObject(i); pulled++
                val opId = o.getString("op_id"); val device = o.getString("device")
                if (device != me) {
                    val pub = signerKey(c, device, cache, devices)
                    if (pub == null || !Crypto.verify(pub, "$opId\n${o.getString("sealed")}", o.getString("sig"))) errors += "rejected $opId: unknown, revoked or invalid signature"
                    else try {
                        val meta = JSONObject(String(Crypto.open(opsKey, Crypto.unb64(o.getString("sealed")), "$vaultId:op:$opId")))
                        if (meta.getString("device") != device || "${meta.getString("device")}:${meta.getInt("seq")}" != opId) errors += "rejected $opId: device mismatch"
                        else {
                            val deleted = meta.getBoolean("deleted")
                            var content: ByteArray? = null
                            if (!deleted) {
                                val hash = meta.getString("hash")
                                content = Crypto.open(blobKey, c.raw("GET", c.v("/blobs/${Crypto.blobId(key, hash)}"))!!, "$vaultId:blob:$hash")
                                check(Crypto.sha256hex(content) == hash) { "content hash mismatch for $opId" }
                            }
                            when (apply(meta, content)) { "conflict" -> { conflicts += meta.getString("path"); applied++ }; "ignored" -> {}; else -> applied++ }
                        }
                    } catch (e: SecurityException) { errors += "rejected $opId: ${e.message}" }
                }
                after = o.getLong("rseq"); state.meta["cursor"] = after.toString(); state.save() // resumable checkpoint
            }
            if (ops.length() < 200) break
        }
        return Triple(pulled, applied, conflicts to errors)
    }

    /** Apply one remote version (same rules as the desktop engine; never loses data). */
    internal fun apply(m: JSONObject, content: ByteArray?): String {
        val path = m.getString("path"); val f = file(path)
        val cur = state.files[path]
        val local: VV = cur?.optJSONObject("vv")?.let { vvOf(it) } ?: emptyMap()
        val remote = vvOf(m.getJSONObject("vv"))
        val deleted = m.getBoolean("deleted")
        val hash = if (m.isNull("hash")) null else m.getString("hash")
        fun write(vv: VV) {
            if (deleted) f.delete() else atomicWrite(f, content!!)
            state.files[path] = JSONObject().put("hash", hash ?: JSONObject.NULL).put("size", m.optInt("size")).put("vv", vvJson(vv)).put("deleted", deleted).put("at", m.getString("at")).put("device", m.getString("device"))
        }
        when (compareVV(remote, local)) {
            "equal", "behind" -> return "ignored"
            "ahead" -> { write(remote); return "applied" }
        }
        val curHash = if (cur == null || cur.optBoolean("deleted") || cur.isNull("hash")) null else cur.getString("hash")
        val merged = mergeVV(local, remote)
        if (curHash == hash) { cur?.put("vv", vvJson(merged)); return "merged" }
        if (deleted) { // remote deleted, local edited: keep the edit and republish it
            val mine = identity().deviceId
            if (f.exists()) enqueue(path, curHash, f.length().toInt(), merged.toMutableMap().also { it[mine] = (it[mine] ?: 0) + 1 }, false)
            return "conflict"
        }
        if (curHash == null || !f.exists()) { write(remote); return "applied" }
        val remoteWins = hash!! > curHash
        val loserContent = if (remoteWins) f.readBytes() else content!!
        val loserAt = if (remoteWins) cur!!.optString("at", Instant.now().toString()) else m.getString("at")
        val loserDev = if (remoteWins) cur!!.optString("device", identity().deviceId) else m.getString("device")
        val copy = conflictName(path, loserAt, loserDev)
        if (!file(copy).exists()) writeLocal(copy, loserContent)
        if (remoteWins) write(merged) else enqueue(path, curHash, f.length().toInt(), merged, false)
        return "conflict"
    }

    fun syncNow(): SyncReport {
        val t0 = System.currentTimeMillis(); val c = client()
        val p1 = push(c)
        val (pulled, applied, ce) = pull(c)
        val p2 = push(c)
        state.meta["last_sync"] = Instant.now().toString(); state.save()
        return SyncReport(p1 + p2, pulled, applied, ce.first, ce.second, System.currentTimeMillis() - t0)
    }
}
