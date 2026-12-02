package app.brainos.android.data

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import app.brainos.android.core.Replica
import app.brainos.android.core.SecretStore
import app.brainos.android.core.atomicWrite
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Secrets encrypted with a non-exportable AES key held by the Android Keystore (hardware-backed where available). */
class KeystoreSecretStore(private val dir: File) : SecretStore {
    private val alias = "brainos-secrets-v1"
    init { dir.mkdirs() }
    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(alias, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        g.init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build())
        return g.generateKey()
    }
    override fun get(name: String): ByteArray? {
        val f = File(dir, name); if (!f.exists()) return null
        val b = f.readBytes()
        val c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, b.copyOfRange(0, 12)))
        return c.doFinal(b.copyOfRange(12, b.size))
    }
    override fun put(name: String, value: ByteArray) {
        val c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.ENCRYPT_MODE, key())
        atomicWrite(File(dir, name), c.iv + c.doFinal(value))
    }
    override fun delete(name: String) { File(dir, name).delete() }
}

data class Doc(val path: String, val title: String, val kind: String, val type: String?, val project: String?, val snippet: String = "", val updated: Long = 0)
data class Task(val project: String, val text: String, val line: Int)

/** Minimal frontmatter reader: top-level scalar keys only (enough for title/type/project/date). */
fun frontmatter(text: String): Pair<Map<String, String>, String> {
    if (!text.startsWith("---\n")) return emptyMap<String, String>() to text
    val end = text.indexOf("\n---", 4); if (end < 0) return emptyMap<String, String>() to text
    val m = mutableMapOf<String, String>()
    for (l in text.substring(4, end).lines()) {
        val r = Regex("^([A-Za-z_][\\w-]*):\\s*(.*)$").find(l) ?: continue
        val v = r.groupValues[2].trim().removeSurrounding("\"").removeSurrounding("'")
        if (v.isNotEmpty() && !v.startsWith("[") && !v.startsWith("{")) m[r.groupValues[1]] = v
    }
    return m to text.substring((text.indexOf('\n', end + 1)).let { if (it < 0) text.length else it + 1 })
}

/** Full-text index (SQLite FTS4) over the replica's Markdown. Derived data: rebuilt from the files at any time. */
class Library(ctx: Context, private val replica: Replica) : SQLiteOpenHelper(ctx, "library.db", null, 1) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE VIRTUAL TABLE docs USING fts4(path, title, body, kind, type, project, updated, tokenize=unicode61)")
    }
    override fun onUpgrade(db: SQLiteDatabase, o: Int, n: Int) { db.execSQL("DROP TABLE IF EXISTS docs"); onCreate(db) }

    private fun kindOf(path: String) = when {
        path.startsWith("brain/") || path.contains("/memory/") -> "memory"
        path.startsWith("inbox/raw/") -> "capture"
        path.startsWith("inbox/") -> "proposal"
        path.contains("/sessions/") -> "handoff"
        path.startsWith("manuals/") || path.contains("/manuals/") -> "manual"
        path.startsWith("projects/") -> "project"
        else -> "note"
    }

    fun rebuild(): Int {
        val db = writableDatabase; var n = 0
        db.beginTransaction()
        try {
            db.execSQL("DELETE FROM docs")
            replica.root.walkTopDown().onEnter { it.name !in setOf("system", "archive", "templates") || it == replica.root }
                .filter { it.isFile && it.name.endsWith(".md") && !it.name.startsWith(".") }.forEach { f ->
                    val path = f.relativeTo(replica.root).path
                    val (fm, body) = frontmatter(f.readText())
                    val title = fm["title"] ?: Regex("(?m)^#\\s+(.+)$").find(body)?.groupValues?.get(1) ?: (if (path.startsWith("inbox/raw/")) body.lines().firstOrNull { it.isNotBlank() }?.take(80) else null) ?: f.nameWithoutExtension.substringBefore("--").replace('-', ' ')
                    db.insert("docs", null, ContentValues().apply {
                        put("path", path); put("title", title); put("body", body); put("kind", kindOf(path)); put("type", fm["type"])
                        put("project", fm["project"] ?: Regex("^projects/([^/]+)/").find(path)?.groupValues?.get(1)); put("updated", f.lastModified().toString())
                    }); n++
                }
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
        return n
    }

    private fun docs(sql: String, args: Array<String>): List<Doc> = readableDatabase.rawQuery(sql, args).use { c ->
        buildList { while (c.moveToNext()) add(Doc(c.getString(0), c.getString(1), c.getString(2), c.getString(3), c.getString(4), c.getString(5) ?: "", c.getString(6)?.toLongOrNull() ?: 0)) }
    }

    /** Word-prefix search; best matches first (FTS4 has no bm25, so rank title hits above body hits). */
    fun search(q: String, limit: Int = 50): List<Doc> {
        val terms = Regex("[\\p{L}\\p{N}]+").findAll(q.lowercase()).map { it.value }.filter { it.isNotEmpty() }.toList()
        if (terms.isEmpty()) return emptyList()
        val sel = "SELECT path, title, kind, type, project, snippet(docs, '[', ']', '…', 2, 12), updated FROM docs WHERE docs MATCH ? ORDER BY CAST(updated AS INTEGER) DESC LIMIT $limit"
        val inTitle = docs(sel, arrayOf(terms.joinToString(" ") { "title:$it*" }))
        val any = docs(sel, arrayOf(terms.joinToString(" ") { "$it*" }))
        return (inTitle + any.filter { a -> inTitle.none { it.path == a.path } }).take(limit)
    }
    fun recent(kind: String? = null, limit: Int = 30) = docs("SELECT path, title, kind, type, project, '', updated FROM docs ${if (kind != null) "WHERE kind = ?" else ""} ORDER BY CAST(updated AS INTEGER) DESC LIMIT $limit", if (kind != null) arrayOf(kind) else arrayOf())
    fun projects(): List<Doc> = docs("SELECT path, title, kind, type, project, substr(body, 1, 400), updated FROM docs WHERE path LIKE 'projects/%/STATUS.md' ORDER BY project", arrayOf())
    fun byProject(project: String, kind: String) = docs("SELECT path, title, kind, type, project, '', updated FROM docs WHERE project = ? AND kind = ? ORDER BY path DESC", arrayOf(project, kind))

    fun openTasks(): List<Task> = File(replica.root, "projects").listFiles().orEmpty().sortedBy { it.name }.flatMap { p ->
        File(p, "TASKS.md").takeIf { it.exists() }?.readLines()?.mapIndexedNotNull { i, l -> Regex("^\\s*-\\s+\\[ \\]\\s+(.+)$").find(l)?.let { Task(p.name, it.groupValues[1], i + 1) } }.orEmpty()
    }
}
