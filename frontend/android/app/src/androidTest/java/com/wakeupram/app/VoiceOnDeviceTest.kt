package com.wakeupram.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.wakeupram.app.voice.FRAME
import com.wakeupram.app.voice.ProfileStore
import com.wakeupram.app.voice.SAMPLE_RATE
import com.wakeupram.app.voice.Sensitivity
import com.wakeupram.app.voice.SpeakerProfile
import com.wakeupram.app.voice.SpeechModels
import com.wakeupram.app.voice.dot
import kotlin.math.PI
import kotlin.math.sin
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** What only a real Android can show: the packaged models load, and the voice
 * profile survives the keystore. Accuracy is measured elsewhere (docs/VOICE.md). */
@RunWith(AndroidJUnit4::class)
class VoiceOnDeviceTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    @Test
    fun packagedModelsLoadAndRun() {
        val models = SpeechModels(context.assets)
        val tone = FloatArray(2 * SAMPLE_RATE) { (0.3 * sin(2 * PI * 220 * it / SAMPLE_RATE)).toFloat() }
        assertTrue(models.speechProbability(FloatArray(FRAME)) < 0.5f)
        assertFalse(models.containsWakeWord(tone, Sensitivity.HIGH))
        val embedding = models.embed(tone)
        assertEquals(1f, dot(embedding, embedding), 1e-3f)
    }

    @Test
    fun voiceProfileIsEncryptedPerAccountAndDeletable() {
        val store = ProfileStore(context)
        val sample = floatArrayOf(0.6f, 0.8f)
        store.save("test-a", SpeakerProfile(List(4) { sample }, 42L, Sensitivity.HIGH))
        val loaded = store.load("test-a")!!
        assertEquals(42L, loaded.createdAt)
        assertEquals(Sensitivity.HIGH, loaded.sensitivity)
        assertEquals(1f, loaded.score(sample), 1e-4f)
        assertNull(store.load("test-b"))
        val onDisk = context.noBackupFilesDir.listFiles()!!.filter { it.name.startsWith("voice-") }
        assertTrue(onDisk.none { String(it.readBytes(), Charsets.ISO_8859_1).contains("samples") })
        store.delete("test-a")
        assertNull(store.load("test-a"))
    }

    @Test
    fun recentPatternsAreKeptPerAccountAndDeletedWithTheProfile() {
        val store = ProfileStore(context)
        store.savePatterns("test-a", listOf(byteArrayOf(1, 2, 3), byteArrayOf(4)))
        assertEquals(listOf(listOf<Byte>(1, 2, 3), listOf<Byte>(4)), store.loadPatterns("test-a").map { it.toList() })
        assertTrue(store.loadPatterns("test-b").isEmpty())
        store.delete("test-a")
        assertTrue(store.loadPatterns("test-a").isEmpty())
    }

    @Test
    fun vaultReadsBackWhatItSealedAndNothingElse() {
        val vault = Vault("wakeupram.test")
        val sealed = vault.seal("token".toByteArray())
        assertFalse(String(sealed, Charsets.ISO_8859_1).contains("token"))
        assertEquals("token", String(vault.open(sealed)!!))
        sealed[sealed.size - 1] = (sealed.last() + 1).toByte()
        assertNull(vault.open(sealed))
    }
}
