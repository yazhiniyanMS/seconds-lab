package app.brainos.android.data

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import app.brainos.android.core.RelayError
import app.brainos.android.core.Replica
import app.brainos.android.core.SyncReport
import java.io.File
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.util.concurrent.TimeUnit

/** Process-wide state: the vault replica and its search index. All replica mutations go through [lock]. */
object AppState {
    lateinit var replica: Replica; private set
    lateinit var library: Library; private set
    val lock = Any()
    @Volatile var lastReport: SyncReport? = null
    @Volatile var lastError: String? = null

    fun init(ctx: Context) {
        if (::replica.isInitialized) return
        val dir = ctx.filesDir
        replica = Replica(File(dir, "vault"), File(dir, "state"), KeystoreSecretStore(File(dir, "secrets")))
        library = Library(ctx.applicationContext, replica)
    }

    fun syncNow(): SyncReport = synchronized(lock) {
        try {
            val r = replica.syncNow()
            lastReport = r; lastError = null
            library.rebuild()
            r
        } catch (e: Exception) { lastError = e.message ?: e.toString(); throw e }
    }

    /** A capture shared from another app, waiting for the user to review and confirm. Never saved automatically. */
    @Volatile var pendingShare: app.brainos.android.core.CaptureSpec? = null

    /** Save a capture as a new file in inbox/raw. The desktop turns it into a reviewable proposal; nothing is edited in place. */
    fun capture(ctx: Context, spec: app.brainos.android.core.CaptureSpec): String = synchronized(lock) {
        val now = LocalDateTime.now()
        val path = "inbox/raw/${now.format(DateTimeFormatter.ofPattern("yyyy-MM-dd-HHmmss"))}-phone-${app.brainos.android.core.Crypto.randomHex(2)}.md"
        val body = app.brainos.android.core.formatCapture(spec, java.time.Instant.now().toString())
        replica.writeLocal(path, body.toByteArray())   // written locally first: a failed network never loses a capture
        library.rebuild()
        SyncWorker.now(ctx)
        path
    }
    fun capture(ctx: Context, text: String, via: String): String = capture(ctx, app.brainos.android.core.CaptureSpec(text = text, via = via))

    fun pendingUploads() = synchronized(lock) { replica.state.outbox.size }
}

class SyncWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result {
        AppState.init(applicationContext)
        if (!AppState.replica.paired) return Result.success()
        return try { AppState.syncNow(); Result.success() }
        catch (e: RelayError) { if (e.status == 0 || e.status >= 500) Result.retry() else Result.failure() } // offline/server: retry with backoff
        catch (e: Exception) { Result.failure() }
    }
    companion object {
        private val net = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
        fun schedule(ctx: Context) = WorkManager.getInstance(ctx).enqueueUniquePeriodicWork("brainos-sync", ExistingPeriodicWorkPolicy.KEEP,
            PeriodicWorkRequestBuilder<SyncWorker>(15, TimeUnit.MINUTES).setConstraints(net).build())
        fun now(ctx: Context) = WorkManager.getInstance(ctx).enqueueUniqueWork("brainos-sync-now", ExistingWorkPolicy.REPLACE,
            OneTimeWorkRequestBuilder<SyncWorker>().setConstraints(net).build())
    }
}
