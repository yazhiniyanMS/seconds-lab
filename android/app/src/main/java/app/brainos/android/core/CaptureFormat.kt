package app.brainos.android.core

/** What the phone writes into inbox/raw. Pure Kotlin so the format is unit-tested and matches the desktop reader (src/inbox/inbox.ts ingestPhoneCapture). */
enum class CaptureKind(val key: String, val label: String) { NOTE("note", "Note"), IDEA("idea", "Idea"), TASK("task", "Task"), LINK("link", "Link"), RESEARCH("research", "Research") }

data class CaptureSpec(val kind: CaptureKind = CaptureKind.NOTE, val text: String, val via: String = "typed", val project: String? = null, val tags: List<String> = emptyList(), val url: String? = null)

private val URL_RE = Regex("https?://\\S+")
private fun yamlScalar(s: String) = if (Regex("^[A-Za-z0-9_./:@+-]+$").matches(s)) s else "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

fun cleanTags(raw: String) = raw.split(',', ';').map { it.trim().removePrefix("#") }.filter { it.isNotEmpty() && it.length <= 40 && !it.contains('\n') }.distinct().take(20)

/** Frontmatter + body. Throws on an empty capture or a non-http(s) link, so nothing invalid is ever queued for upload. */
fun formatCapture(spec: CaptureSpec, nowIso: String): String {
    val text = spec.text.trim()
    require(text.isNotEmpty()) { "Nothing to capture" }
    require(text.length <= 20000) { "Capture is longer than 20,000 characters" }
    val url = spec.url?.trim()?.ifEmpty { null }
    if (url != null) require(Regex("^https?://\\S+$").matches(url)) { "Link must start with http:// or https://" }
    require(spec.kind != CaptureKind.LINK || url != null) { "A link capture needs a URL" }
    val sb = StringBuilder("---\nsource: phone\ncaptured_via: ${spec.via}\ncaptured: $nowIso\nkind: ${spec.kind.key}\n")
    spec.project?.takeIf { it.isNotBlank() }?.let { sb.append("project: ${yamlScalar(it)}\n") }
    if (spec.tags.isNotEmpty()) sb.append("tags: [${spec.tags.joinToString(", ") { yamlScalar(it) }}]\n")
    url?.let { sb.append("url: ${yamlScalar(it)}\n") }
    sb.append("---\n").append(text).append('\n')
    return sb.toString()
}

/** Text shared from another app: a lone URL (or a subject plus URL) becomes a link capture; everything else is a note. Nothing is saved until the user confirms. */
fun fromShare(subject: String?, text: String?): CaptureSpec {
    val t = text?.trim().orEmpty()
    val url = URL_RE.find(t)?.value
    if (url != null) {
        val rest = (subject?.takeIf { it.isNotBlank() } ?: t.replace(url, "").trim()).ifBlank { url }
        return CaptureSpec(CaptureKind.LINK, rest, "share", url = url)
    }
    return CaptureSpec(CaptureKind.NOTE, listOfNotNull(subject?.takeIf { it.isNotBlank() && it != t }, t).joinToString("\n\n"), "share")
}
