package app.brainos.android.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.assertThrows
import org.junit.Test

class CaptureFormatTest {
    @Test fun formatsFrontmatterTheDesktopReads() {
        val s = formatCapture(CaptureSpec(CaptureKind.IDEA, " A widget for capture ", "voice", "atlas", listOf("mobile", "ux")), "2026-12-02T00:00:00Z")
        assertEquals("---\nsource: phone\ncaptured_via: voice\ncaptured: 2026-12-02T00:00:00Z\nkind: idea\nproject: atlas\ntags: [mobile, ux]\n---\nA widget for capture\n", s)
    }
    @Test fun quotesUnsafeScalars() {
        val s = formatCapture(CaptureSpec(CaptureKind.LINK, "Read: this", url = "https://example.com/a?b=1", tags = listOf("a b")), "t")
        assertTrue(s.contains("url: \"https://example.com/a?b=1\"") || s.contains("url: https://example.com/a?b=1"))
        assertTrue(s.contains("tags: [\"a b\"]"))
    }
    @Test fun rejectsInvalidCaptures() {
        assertThrows(IllegalArgumentException::class.java) { formatCapture(CaptureSpec(text = "  "), "t") }
        assertThrows(IllegalArgumentException::class.java) { formatCapture(CaptureSpec(CaptureKind.LINK, "x"), "t") }
        assertThrows(IllegalArgumentException::class.java) { formatCapture(CaptureSpec(CaptureKind.LINK, "x", url = "javascript:alert(1)"), "t") }
    }
    @Test fun cleansTags() { assertEquals(listOf("a", "b"), cleanTags("#a, b; a,  ")) }
    @Test fun shareBecomesLinkOrNote() {
        val l = fromShare("An article", "https://example.com/x")
        assertEquals(CaptureKind.LINK, l.kind); assertEquals("https://example.com/x", l.url); assertEquals("An article", l.text); assertEquals("share", l.via)
        val n = fromShare(null, "just some words")
        assertEquals(CaptureKind.NOTE, n.kind); assertEquals("just some words", n.text)
    }
}
