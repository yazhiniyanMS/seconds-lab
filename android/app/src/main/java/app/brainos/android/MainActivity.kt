package app.brainos.android

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import app.brainos.android.data.AppState
import app.brainos.android.data.SyncWorker
import app.brainos.android.ui.BrainApp

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        AppState.init(applicationContext)
        if (AppState.replica.paired) SyncWorker.schedule(applicationContext)
        handleShare(intent)
        setContent { BrainTheme { BrainApp() } }
    }

    override fun onNewIntent(intent: android.content.Intent) { super.onNewIntent(intent); setIntent(intent); handleShare(intent) }

    /** Share sheet: text and links from other apps arrive as a draft in Capture. Nothing is saved or uploaded until the user taps Save. */
    private fun handleShare(i: android.content.Intent?) {
        if (i?.action != android.content.Intent.ACTION_SEND || i.type?.startsWith("text/") != true) return
        val text = i.getStringExtra(android.content.Intent.EXTRA_TEXT) ?: return
        AppState.pendingShare = app.brainos.android.core.fromShare(i.getStringExtra(android.content.Intent.EXTRA_SUBJECT), text)
    }
}

/** Graphite + muted mint, the same tokens as the desktop app (docs/ACCESSIBILITY.md). No gradients. */
@Composable
fun BrainTheme(content: @Composable () -> Unit) {
    val dark = darkColorScheme(
        primary = Color(0xFF8EBFA6), onPrimary = Color(0xFF101211), primaryContainer = Color(0xFF1D2A23), onPrimaryContainer = Color(0xFFE6EAE6),
        background = Color(0xFF101211), onBackground = Color(0xFFE6EAE6), surface = Color(0xFF151816), onSurface = Color(0xFFE6EAE6),
        surfaceVariant = Color(0xFF1B1F1C), onSurfaceVariant = Color(0xFFA0AAA2), outline = Color(0xFF353D37), outlineVariant = Color(0xFF292F2B),
        surfaceContainer = Color(0xFF1B1F1C), surfaceContainerHigh = Color(0xFF222824), error = Color(0xFFD98C84), secondaryContainer = Color(0xFF1D2A23), onSecondaryContainer = Color(0xFFE6EAE6))
    val light = lightColorScheme(
        primary = Color(0xFF486F58), onPrimary = Color.White, primaryContainer = Color(0xFFE5EEE7), onPrimaryContainer = Color(0xFF202522),
        background = Color(0xFFF5F5F1), onBackground = Color(0xFF202522), surface = Color(0xFFF5F5F1), onSurface = Color(0xFF202522),
        surfaceVariant = Color(0xFFECEEE9), onSurfaceVariant = Color(0xFF59635B), outline = Color(0xFFC9D0C8), outlineVariant = Color(0xFFDDE1DA),
        surfaceContainer = Color(0xFFECEEE9), surfaceContainerHigh = Color(0xFFE4E8E2), error = Color(0xFFA64B47), secondaryContainer = Color(0xFFE5EEE7), onSecondaryContainer = Color(0xFF202522))
    MaterialTheme(colorScheme = if (isSystemInDarkTheme()) dark else light, content = content)
}
