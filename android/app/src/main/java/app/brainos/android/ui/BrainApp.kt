package app.brainos.android.ui

import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.speech.RecognizerIntent
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.brainos.android.core.CaptureKind
import app.brainos.android.core.CaptureSpec
import app.brainos.android.core.cleanTags
import app.brainos.android.core.Replica
import app.brainos.android.data.AppState
import app.brainos.android.data.Doc
import app.brainos.android.data.SyncWorker
import app.brainos.android.data.frontmatter
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private val tabs = listOf("Home", "Search", "Capture", "Knowledge", "Projects")

@Composable
fun BrainApp() {
    var paired by remember { mutableStateOf(AppState.replica.paired) }
    var tab by remember { mutableIntStateOf(if (AppState.pendingShare != null) 2 else 0) }
    var open by remember { mutableStateOf<String?>(null) }
    var settings by remember { mutableStateOf(false) }
    var refresh by remember { mutableIntStateOf(0) }
    if (!paired) { PairScreen { paired = true; refresh++ }; return }
    open?.let { p -> BackHandler { open = null }; NoteScreen(p) { open = null }; return }
    if (settings) { BackHandler { settings = false }; Scaffold { pad -> Column(Modifier.padding(pad).padding(horizontal = 16.dp).fillMaxSize().verticalScroll(rememberScrollState())) { TextButton(onClick = { settings = false }) { Text("← Back") }; SyncScreen(onUnpaired = { paired = false; settings = false }) { refresh++ } } }; return }
    Scaffold(bottomBar = {
        NavigationBar { tabs.forEachIndexed { i, t -> NavigationBarItem(selected = tab == i, onClick = { tab = i }, icon = { Text(t.take(1), fontWeight = FontWeight.SemiBold) }, label = { Text(t, maxLines = 1) }) } }
    }) { pad ->
        Column(Modifier.padding(pad).padding(horizontal = 16.dp).fillMaxSize()) {
            when (tab) {
                0 -> HomeScreen(refresh, onOpen = { open = it }, onSettings = { settings = true }, onCapture = { tab = 2 })
                1 -> SearchScreen { open = it }
                2 -> CaptureScreen(refresh) { open = it }
                3 -> KnowledgeScreen(refresh) { open = it }
                4 -> ProjectsScreen { open = it }
            }
        }
    }
}

@Composable private fun H(t: String) = Text(t, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 16.dp, bottom = 8.dp).semantics { heading() })
@Composable private fun Dim(t: String) = Text(t, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
private fun day(ms: Long) = if (ms == 0L) "" else DateTimeFormatter.ofPattern("d MMM HH:mm").withZone(ZoneId.systemDefault()).format(Instant.ofEpochMilli(ms))

@Composable
private fun DocRow(d: Doc, onOpen: (String) -> Unit) {
    Column(Modifier.fillMaxWidth().clickable { onOpen(d.path) }.padding(vertical = 10.dp)) {
        Text(d.title, style = MaterialTheme.typography.bodyLarge)
        Dim(listOfNotNull(d.type ?: d.kind, d.project, day(d.updated).ifEmpty { null }).joinToString(" · "))
        if (d.snippet.isNotBlank()) Text(d.snippet.replace("\n", " "), style = MaterialTheme.typography.bodySmall, maxLines = 2)
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
}

// ------------------------------------------------------------------ Pairing
@Composable
fun PairScreen(onPaired: () -> Unit) {
    val ctx = LocalContext.current; val scope = rememberCoroutineScope()
    var payload by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("${Build.MANUFACTURER.replaceFirstChar { it.uppercase() }} ${Build.MODEL}") }
    var pending by remember { mutableStateOf<Replica.PendingJoin?>(null) }
    var status by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    Scaffold { pad ->
        Column(Modifier.padding(pad).padding(16.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Connect to your BrainOS vault", style = MaterialTheme.typography.titleLarge, modifier = Modifier.semantics { heading() })
            val p = pending
            if (p == null) {
                Text("On your computer open Sync & Devices → Add a device (or run brain sync pair). Scan the QR code, or paste the pairing text.")
                OutlinedButton(onClick = {
                    GmsBarcodeScanning.getClient(ctx).startScan().addOnSuccessListener { payload = it.rawValue ?: "" }.addOnFailureListener { status = "Scanner unavailable: ${it.message}. Paste the pairing text instead." }
                }, modifier = Modifier.fillMaxWidth()) { Text("Scan QR code") }
                OutlinedTextField(payload, { payload = it.trim() }, label = { Text("Pairing text (brainos-pair:v1:…)") }, modifier = Modifier.fillMaxWidth(), minLines = 2)
                OutlinedTextField(name, { name = it }, label = { Text("Name for this device") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
                Button(enabled = !busy && payload.startsWith("brainos-pair:"), modifier = Modifier.fillMaxWidth(), onClick = {
                    busy = true; status = "Contacting the relay…"
                    scope.launch {
                        try { pending = withContext(Dispatchers.IO) { AppState.replica.beginJoin(payload, name, "phone", "Android ${Build.VERSION.RELEASE}") }; status = null }
                        catch (e: Exception) { status = e.message }
                        busy = false
                    }
                }) { Text("Continue") }
            } else {
                Text("Check that your computer shows the same code:")
                Text(p.sas.chunked(3).joinToString(" "), fontSize = 40.sp, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold, modifier = Modifier.semantics { heading() })
                Dim("If the codes differ, someone may be intercepting the connection: cancel.")
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(enabled = !busy, onClick = {
                        busy = true; status = "Codes match. Approve on your computer, then the vault downloads (end-to-end encrypted)…"
                        scope.launch {
                            try {
                                val r = withContext(Dispatchers.IO) { synchronized(AppState.lock) { AppState.replica.completeJoin(p) }.also { AppState.library.rebuild() } }
                                SyncWorker.schedule(ctx); status = "Synced ${r.applied} files."; onPaired()
                            } catch (e: Exception) { status = e.message; busy = false }
                        }
                    }) { Text("Codes match") }
                    OutlinedButton(enabled = !busy, onClick = { pending = null; status = "Cancelled." }) { Text("Cancel") }
                }
            }
            status?.let { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
    }
}

// ------------------------------------------------------------------ Home
@Composable
fun HomeScreen(refresh: Int, onOpen: (String) -> Unit, onSettings: () -> Unit, onCapture: () -> Unit) {
    var recent by remember { mutableStateOf(listOf<Doc>()) }
    var projects by remember { mutableStateOf(listOf<Doc>()) }
    var tasks by remember { mutableStateOf(listOf<app.brainos.android.data.Task>()) }
    var handoffs by remember { mutableStateOf(listOf<Doc>()) }
    LaunchedEffect(refresh) { withContext(Dispatchers.IO) { recent = AppState.library.recent("memory", 6); projects = AppState.library.projects(); tasks = AppState.library.openTasks().take(5); handoffs = AppState.library.recent("handoff", 3) } }
    val meta = AppState.replica.state.meta; val pending = AppState.pendingUploads()
    LazyColumn {
        item { Row(Modifier.fillMaxWidth().padding(top = 16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) { Text("Home", style = MaterialTheme.typography.headlineSmall, modifier = Modifier.semantics { heading() }); TextButton(onClick = onSettings) { Text("Settings") } } }
        item { Dim(syncLine(meta["last_sync"], pending, AppState.lastError)); Spacer(Modifier.height(8.dp)); Button(onClick = onCapture, modifier = Modifier.fillMaxWidth()) { Text("Capture something") } }
        item { H("Recent memories") }
        if (recent.isEmpty()) item { Dim("No memories on this device yet. Sync to fetch them.") }
        items(recent, key = { "r" + it.path }) { DocRow(it, onOpen) }
        item { H("Active projects") }
        if (projects.isEmpty()) item { Dim("No projects in this vault.") }
        items(projects, key = { "p" + it.path }) { p -> Column(Modifier.fillMaxWidth().clickable { onOpen(p.path) }.padding(vertical = 8.dp)) { Text(p.project ?: p.title, style = MaterialTheme.typography.bodyLarge) } ; HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant) }
        item { H("Open tasks") }
        if (tasks.isEmpty()) item { Dim("No open tasks.") }
        items(tasks, key = { "t${it.project}:${it.line}" }) { t -> Row(Modifier.padding(vertical = 5.dp)) { Text("☐  ", color = MaterialTheme.colorScheme.primary); Column { Text(t.text); Dim(t.project) } } }
        item { H("Recent sessions") }
        if (handoffs.isEmpty()) item { Dim("No session handoffs yet.") }
        items(handoffs, key = { "h" + it.path }) { DocRow(it, onOpen) }
    }
}

/** Sync state in plain words: saved locally / waiting / failed / synced. Never claims more than the replica records. */
fun syncLine(lastSync: String?, pending: Int, error: String?): String = when {
    error != null -> "Sync failed: $error. Changes stay saved on this phone."
    pending > 0 -> "$pending change(s) saved on this phone, waiting to upload"
    lastSync != null -> "Synced " + day(Instant.parse(lastSync).toEpochMilli())
    else -> "Not synced yet"
}

// ------------------------------------------------------------------ Knowledge
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun KnowledgeScreen(refresh: Int, onOpen: (String) -> Unit) {
    var all by remember { mutableStateOf(listOf<Doc>()) }
    var type by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(refresh) { all = withContext(Dispatchers.IO) { AppState.library.recent("memory", 300) } }
    val types = all.mapNotNull { it.type }.distinct().sorted()
    val shown = all.filter { type == null || it.type == type }
    H("Knowledge")
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        FilterChip(selected = type == null, onClick = { type = null }, label = { Text("All") })
        types.forEach { t -> FilterChip(selected = type == t, onClick = { type = if (type == t) null else t }, label = { Text(t) }) }
    }
    Spacer(Modifier.height(8.dp))
    Dim("${shown.size} memor${if (shown.size == 1) "y" else "ies"} on this device")
    LazyColumn { items(shown, key = { it.path }) { DocRow(it, onOpen) } }
}

// ------------------------------------------------------------------ Capture
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CaptureScreen(refresh: Int, onOpen: (String) -> Unit) {
    val ctx = LocalContext.current; val scope = rememberCoroutineScope()
    val shared = remember { AppState.pendingShare.also { AppState.pendingShare = null } }
    var text by remember { mutableStateOf(shared?.text ?: "") }
    var kind by remember { mutableStateOf(shared?.kind ?: CaptureKind.NOTE) }
    var url by remember { mutableStateOf(shared?.url ?: "") }
    var tags by remember { mutableStateOf("") }
    var project by remember { mutableStateOf<String?>(null) }
    var via by remember { mutableStateOf(shared?.via ?: "typed") }
    var msg by remember { mutableStateOf<String?>(if (shared != null) "Shared from another app. Review it, then tap Save; nothing was saved or uploaded yet." else null) }
    var recent by remember { mutableStateOf(listOf<Doc>()) }
    var projects by remember { mutableStateOf(listOf<Doc>()) }
    var tick by remember { mutableIntStateOf(0) }
    LaunchedEffect(refresh, tick) { withContext(Dispatchers.IO) { recent = AppState.library.recent("capture", 20); projects = AppState.library.projects() } }
    val voice = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        r.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()?.let { text = (text + " " + it).trim(); via = "voice" }
    }
    fun ocr(img: InputImage) = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS).process(img)
        .addOnSuccessListener { t -> if (t.text.isBlank()) msg = "No text found in the image." else { text = (text + "\n" + t.text).trim(); via = "ocr" } }
        .addOnFailureListener { msg = "Text recognition failed: ${it.message}" }
    val photo = rememberLauncherForActivityResult(ActivityResultContracts.TakePicturePreview()) { b: Bitmap? -> b?.let { ocr(InputImage.fromBitmap(it, 0)) } }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { u: Uri? -> u?.let { ocr(InputImage.fromFilePath(ctx, it)) } }

    LazyColumn {
        item {
            H("Capture")
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) { CaptureKind.entries.forEach { k -> FilterChip(selected = kind == k, onClick = { kind = k }, label = { Text(k.label) }) } }
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(text, { text = it }, placeholder = { Text(if (kind == CaptureKind.TASK) "One line: what needs doing?" else "A decision, an idea, something to remember…") }, modifier = Modifier.fillMaxWidth().heightIn(min = 120.dp), keyboardOptions = KeyboardOptions(imeAction = ImeAction.Default))
            if (kind == CaptureKind.LINK) OutlinedTextField(url, { url = it }, label = { Text("Link") }, singleLine = true, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
            OutlinedTextField(tags, { tags = it }, label = { Text("Tags (comma separated)") }, singleLine = true, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
            if (projects.isNotEmpty()) { Dim("Project (optional)"); FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) { projects.forEach { p -> val slug = p.project ?: return@forEach; FilterChip(selected = project == slug, onClick = { project = if (project == slug) null else slug }, label = { Text(slug) }) } } }
            Row(Modifier.padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Button(enabled = text.isNotBlank(), onClick = {
                    val spec = CaptureSpec(kind, text, via, project, cleanTags(tags), url.trim().ifEmpty { null })
                    scope.launch {
                        try { withContext(Dispatchers.IO) { AppState.capture(ctx, spec) }; text = ""; url = ""; tags = ""; via = "typed"; msg = "Saved on this phone. It syncs to your computer, where you review it in the Memory Inbox."; tick++ }
                        catch (e: IllegalArgumentException) { msg = e.message }
                    }
                }) { Text("Save") }
                OutlinedButton(onClick = { try { voice.launch(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)) } catch (e: Exception) { msg = "Voice input is not available on this device." } }) { Text("Voice") }
                OutlinedButton(onClick = { try { photo.launch(null) } catch (e: Exception) { msg = "No camera app available." } }) { Text("Photo") }
                TextButton(onClick = { pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }) { Text("Image") }
            }
            msg?.let { Dim(it) }
            H("Recent captures")
            val pending = AppState.pendingUploads()
            if (pending > 0) Dim("$pending change(s) saved on this phone, waiting to upload")
            if (recent.isEmpty()) Dim("Nothing captured from this device yet.")
        }
        items(recent, key = { it.path }) { DocRow(it, onOpen) }
    }
}

// ------------------------------------------------------------------ Search
@Composable
fun SearchScreen(onOpen: (String) -> Unit) {
    var q by remember { mutableStateOf("") }
    var hits by remember { mutableStateOf(listOf<Doc>()) }
    LaunchedEffect(q) { hits = withContext(Dispatchers.IO) { if (q.isBlank()) AppState.library.recent(null, 30) else AppState.library.search(q) } }
    H("Search")
    OutlinedTextField(q, { q = it }, placeholder = { Text("Search memories, projects, manuals") }, singleLine = true, modifier = Modifier.fillMaxWidth())
    Spacer(Modifier.height(8.dp))
    Dim(if (q.isBlank()) "Recently changed" else "${hits.size} result(s) · works offline")
    LazyColumn { items(hits, key = { it.path }) { DocRow(it, onOpen) } }
}

// ------------------------------------------------------------------ Projects, tasks, handoffs
@Composable
fun ProjectsScreen(onOpen: (String) -> Unit) {
    var projects by remember { mutableStateOf(listOf<Doc>()) }
    var tasks by remember { mutableStateOf(listOf<app.brainos.android.data.Task>()) }
    var handoffs by remember { mutableStateOf(listOf<Doc>()) }
    LaunchedEffect(Unit) { withContext(Dispatchers.IO) { projects = AppState.library.projects(); tasks = AppState.library.openTasks(); handoffs = AppState.library.recent("handoff", 10) } }
    LazyColumn {
        item { H("Projects") }
        if (projects.isEmpty()) item { Dim("No projects in this vault.") }
        items(projects, key = { "p" + it.path }) { p ->
            Column(Modifier.fillMaxWidth().clickable { onOpen(p.path) }.padding(vertical = 10.dp)) {
                Text(p.project ?: p.title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
                Text(frontmatter(p.snippet).second.lines().filter { it.isNotBlank() && !it.startsWith("#") }.take(2).joinToString(" "), style = MaterialTheme.typography.bodySmall, maxLines = 2)
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        }
        item { H("Open tasks (${tasks.size})") }
        items(tasks, key = { "t${it.project}:${it.line}" }) { t -> Row(Modifier.padding(vertical = 6.dp)) { Text("☐  ", color = MaterialTheme.colorScheme.primary); Column { Text(t.text); Dim(t.project) } } }
        item { H("Recent handoffs") }
        if (handoffs.isEmpty()) item { Dim("No session handoffs yet.") }
        items(handoffs, key = { "h" + it.path }) { DocRow(it, onOpen) }
    }
}

// ------------------------------------------------------------------ Sync
@Composable
fun SyncScreen(onUnpaired: () -> Unit, onSynced: () -> Unit) {
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var msg by remember { mutableStateOf<String?>(null) }
    var confirmUnpair by remember { mutableStateOf(false) }
    var tick by remember { mutableIntStateOf(0) }
    val r = AppState.replica
    H("Sync")
    key(tick) {
        val m = r.state.meta
        Kv("Vault", m["vault_name"] ?: "")
        Kv("Relay", m["relay"] ?: "")
        Kv("Last sync", m["last_sync"]?.let { day(Instant.parse(it).toEpochMilli()) } ?: "never")
        Kv("Waiting to upload", "${AppState.pendingUploads()}")
        Kv("This device", r.identity().deviceId)
        AppState.lastReport?.let { Kv("Last result", "↑${it.pushed} ↓${it.applied}${if (it.conflicts.isNotEmpty()) " · ${it.conflicts.size} conflict copies" else ""}${if (it.errors.isNotEmpty()) " · ${it.errors.size} rejected" else ""}") }
        AppState.lastError?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    }
    Row(Modifier.padding(vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Button(enabled = !busy, onClick = {
            busy = true; msg = "Syncing…"
            scope.launch { msg = try { val rep = withContext(Dispatchers.IO) { AppState.syncNow() }; "Done in ${rep.ms} ms" } catch (e: Exception) { "Offline or failed: ${e.message}. Changes stay queued." }; busy = false; tick++; onSynced() }
        }) { Text("Sync now") }
        OutlinedButton(onClick = { confirmUnpair = true }) { Text("Remove vault from this phone") }
    }
    msg?.let { Dim(it) }
    if (confirmUnpair) {
        Text("This deletes the vault copy and its key from this phone. Your computer keeps everything. Revoke this device on the computer to cut its access.", color = MaterialTheme.colorScheme.error)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { synchronized(AppState.lock) { r.unpair(); AppState.library.rebuild() }; onUnpaired() }) { Text("Remove") }
            OutlinedButton(onClick = { confirmUnpair = false }) { Text("Keep") }
        }
    }
    Spacer(Modifier.height(12.dp))
    Dim("Everything is end-to-end encrypted with keys kept in the Android Keystore. The relay only stores ciphertext. Background sync runs about every 15 minutes when online.")
}

@Composable private fun key(k: Int, content: @Composable () -> Unit) = androidx.compose.runtime.key(k) { content() }
@Composable private fun Kv(k: String, v: String) = Row(Modifier.padding(vertical = 3.dp)) { Text(k, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.fillMaxWidth(0.38f)); Text(v, fontFamily = if (v.startsWith("dev_") || v.startsWith("http")) FontFamily.Monospace else null) }

// ------------------------------------------------------------------ Note viewer
@Composable
fun NoteScreen(path: String, onBack: () -> Unit) {
    var text by remember { mutableStateOf("") }
    LaunchedEffect(path) { text = withContext(Dispatchers.IO) { File(AppState.replica.root, path).takeIf { it.exists() }?.readText() ?: "(not on this device)" } }
    val (fm, body) = frontmatter(text)
    Scaffold { pad ->
        Column(Modifier.padding(pad).padding(16.dp).verticalScroll(rememberScrollState())) {
            TextButton(onClick = onBack) { Text("← Back") }
            Dim(path)
            if (fm.isNotEmpty()) Dim(fm.filterKeys { it in setOf("type", "project", "status", "date", "agent", "confidence") }.entries.joinToString(" · ") { "${it.key}: ${it.value}" })
            Spacer(Modifier.height(8.dp))
            for (l in body.lines()) when {
                l.startsWith("# ") -> Text(l.drop(2), style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(vertical = 6.dp).semantics { heading() })
                l.startsWith("## ") -> Text(l.drop(3), style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 10.dp, bottom = 4.dp).semantics { heading() })
                l.startsWith("### ") -> Text(l.drop(4), style = MaterialTheme.typography.titleSmall, modifier = Modifier.semantics { heading() })
                Regex("^\\s*-\\s+\\[ \\]\\s").containsMatchIn(l) -> Text("☐ " + l.substringAfter("] "))
                Regex("^\\s*-\\s+\\[x\\]\\s", RegexOption.IGNORE_CASE).containsMatchIn(l) -> Text("☑ " + l.substringAfter("] "), color = MaterialTheme.colorScheme.onSurfaceVariant)
                Regex("^\\s*[-*]\\s").containsMatchIn(l) -> Text("•  " + l.trimStart().drop(2))
                l.isBlank() -> Spacer(Modifier.height(6.dp))
                else -> Text(l.replace(Regex("\\*\\*([^*]+)\\*\\*"), "$1").replace(Regex("\\[\\[([^\\]|]+)(\\|([^\\]]+))?]]")) { it.groupValues[3].ifEmpty { it.groupValues[1] } })
            }
        }
    }
}
