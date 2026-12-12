package computer.telephone.media

import android.graphics.BitmapFactory
import android.media.MediaExtractor
import android.media.MediaFormat
import android.os.Build
import androidx.test.platform.app.InstrumentationRegistry
import computer.telephone.core.client.AttachmentKind
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.util.UUID

class PreparerTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val data = File(instrumentation.targetContext.noBackupFilesDir, UUID.randomUUID().toString())
    private val preparer = Preparer(data)
    private val previews = Previews(thumbnailSide = 96, waveformBars = 8)
    private val maximumBytes = 1L shl 20
    private val maximumDuration = 60_000L
    private val jpg = Accepts(setOf("image/jpeg"), maximumBytes, 320, 320, 0)
    private val mp4 = Accepts(setOf("video/mp4"), maximumBytes, 320, 320, maximumDuration)
    private val opus = Accepts(setOf("audio/ogg; codecs=opus"), maximumBytes, 0, 0, maximumDuration)
    private val pdf = Accepts(setOf("application/pdf"), maximumBytes, 0, 0, 0)

    @Before
    fun makeDataDirectory() {
        check(data.mkdirs())
    }

    @After
    fun removeDataDirectory() {
        check(data.deleteRecursively())
    }

    @Test
    fun preparesAHeicPhotoWithinTheChatsBounds() =
        runBlocking {
            val source = copyFixture("photo.heic")
            val result = preparer.prepare(Pick.Local(source), AttachmentKind.IMAGE, jpg, previews)
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
                assertEquals(Preparation.Refused(Refusal.NOT_CONVERTIBLE), result)
                assertTrue(listOutputs().isEmpty())
            } else {
                val photo = (result as Preparation.Prepared).file
                assertEquals("image/jpeg", photo.mimeType)
                assertEquals(320 to 240, photo.width to photo.height)
                assertJpeg(photo.file, 320, 240)
                assertJpeg(checkNotNull(photo.thumbnail), 96, 72)
                assertEquals(photo.file.length(), photo.bytes)
            }
        }

    @Test
    fun turnsThePickedPhotoUprightAndDiscardsItsFiles() =
        runBlocking {
            assumeTrue(Build.VERSION.SDK_INT >= Build.VERSION_CODES.P)
            val source = copyFixture("photo-turned.heic")
            val result = preparer.prepare(Pick.Local(source), AttachmentKind.IMAGE, jpg, previews)
            val photo = (result as Preparation.Prepared).file
            assertJpeg(photo.file, 240, 320)
            assertJpeg(checkNotNull(photo.thumbnail), 72, 96)
            assertEquals(2, listOutputs().size)
            preparer.discard(photo)
            assertTrue(listOutputs().isEmpty())
            assertTrue(source.isFile)
        }

    @Test
    fun preparesAMovWithH264AndItsFirstFrame() =
        runBlocking {
            val result = preparer.prepare(Pick.Local(copyFixture("video.mov")), AttachmentKind.VIDEO, mp4, previews)
            val video = (result as Preparation.Prepared).file
            assertEquals("video/mp4", video.mimeType)
            assertEquals(320 to 240, video.width to video.height)
            assertTrue(video.durationMs in 1_950..2_050)
            val tracks = readTracks(video.file)
            val picture = tracks.single { it.getString(MediaFormat.KEY_MIME) == "video/avc" }
            assertEquals(320, picture.getInteger(MediaFormat.KEY_WIDTH))
            assertEquals(240, picture.getInteger(MediaFormat.KEY_HEIGHT))
            assertTrue(tracks.any { it.getString(MediaFormat.KEY_MIME) == "audio/mp4a-latm" })
            assertJpeg(checkNotNull(video.thumbnail), 96, 72)
        }

    @Test
    fun turnsThePickedVideoUprightInTheEncodedFrames() =
        runBlocking {
            val result =
                preparer.prepare(
                    Pick.Local(copyFixture("video-turned.mov")),
                    AttachmentKind.VIDEO,
                    mp4,
                    previews,
                )
            val video = (result as Preparation.Prepared).file
            val picture = readTracks(video.file).single { it.getString(MediaFormat.KEY_MIME) == "video/avc" }
            assertEquals(240, picture.getInteger(MediaFormat.KEY_WIDTH))
            assertEquals(320, picture.getInteger(MediaFormat.KEY_HEIGHT))
            if (picture.containsKey(MediaFormat.KEY_ROTATION)) {
                assertEquals(0, picture.getInteger(MediaFormat.KEY_ROTATION))
            }
            assertJpeg(checkNotNull(video.thumbnail), 72, 96)
        }

    @Test
    fun preparesARecordingAsOggOpusWithAWaveformWhenThePlatformCanEncodeIt() =
        runBlocking {
            val result =
                preparer.prepare(
                    Pick.Local(copyFixture("recording.m4a")),
                    AttachmentKind.VOICE,
                    opus,
                    previews,
                )
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                assertEquals(Preparation.Refused(Refusal.NOT_CONVERTIBLE), result)
                assertTrue(listOutputs().isEmpty())
            } else {
                val voice = (result as Preparation.Prepared).file
                assertEquals("audio/ogg; codecs=opus", voice.mimeType)
                val signature = ByteArray(4)
                voice.file.inputStream().use { assertEquals(signature.size, it.read(signature)) }
                assertEquals("OggS", String(signature, Charsets.US_ASCII))
                val audio = readTracks(voice.file).single()
                assertEquals("audio/opus", audio.getString(MediaFormat.KEY_MIME))
                assertTrue(audio.getLong(MediaFormat.KEY_DURATION) in 2_950_000..3_050_000)
                assertTrue(voice.durationMs in 2_950..3_050)
                assertEquals(previews.waveformBars, voice.waveform.size)
                assertEquals(255, voice.waveform.maxOf { it.toInt() and 255 })
                assertTrue((voice.waveform.first().toInt() and 255) < (voice.waveform.last().toInt() and 255))
            }
        }

    @Test
    fun copiesTheDocumentAndLaunchClearLeavesOnlyThePick() =
        runBlocking {
            val source = copyFixture("document.pdf")
            val result = preparer.prepare(Pick.Local(source), AttachmentKind.FILE, pdf, previews)
            val document = (result as Preparation.Prepared).file
            assertEquals("application/pdf", document.mimeType)
            assertArrayEquals(source.readBytes(), document.file.readBytes())
            assertEquals(listOf(document.file), listOutputs())
            preparer.clear()
            assertTrue(listOutputs().isEmpty())
            assertTrue(source.isFile)
        }

    @Test
    fun refusalsLeaveNoOutput() =
        runBlocking {
            val attachments =
                listOf(
                    Triple("photo.heic", AttachmentKind.IMAGE, jpg),
                    Triple("video.mov", AttachmentKind.VIDEO, mp4),
                    Triple("recording.m4a", AttachmentKind.VOICE, opus),
                    Triple("document.pdf", AttachmentKind.FILE, pdf),
                )
            for ((name, kind, accepts) in attachments) {
                val source = Pick.Local(copyFixture(name))
                assertEquals(
                    Preparation.Refused(Refusal.NOT_CONVERTIBLE),
                    preparer.prepare(source, kind, accepts.copy(mimeTypes = emptySet()), previews),
                )
            }
            assertEquals(
                Preparation.Refused(Refusal.TOO_LONG),
                preparer.prepare(
                    Pick.Local(File(data, "video.mov")),
                    AttachmentKind.VIDEO,
                    mp4.copy(maxDurationMs = 100),
                    previews,
                ),
            )
            assertEquals(
                Preparation.Refused(Refusal.TOO_LARGE),
                preparer.prepare(
                    Pick.Local(File(data, "document.pdf")),
                    AttachmentKind.FILE,
                    pdf.copy(maxBytes = 1),
                    previews,
                ),
            )
            assertTrue(listOutputs().isEmpty())
        }

    @Test
    fun refusesAnOverlongRecordingEvenWithoutAnAcceptedType() =
        runBlocking {
            val source = Pick.Local(copyFixture("recording.m4a"))
            val accepts = opus.copy(mimeTypes = emptySet(), maxDurationMs = 100)
            assertEquals(
                Preparation.Refused(Refusal.TOO_LONG),
                preparer.prepare(source, AttachmentKind.VOICE, accepts, previews),
            )
            assertTrue(listOutputs().isEmpty())
        }

    private fun copyFixture(name: String): File =
        File(data, name).also { file ->
            instrumentation.context.assets.open(name).use { source ->
                file.outputStream().use { source.copyTo(it) }
            }
        }

    private fun listOutputs(): List<File> = File(data, "prepared").walk().filter(File::isFile).toList()

    private fun assertJpeg(
        file: File,
        width: Int,
        height: Int,
    ) {
        val header = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.path, header)
        assertEquals("image/jpeg", header.outMimeType)
        assertEquals(width to height, header.outWidth to header.outHeight)
    }

    private fun readTracks(file: File): List<MediaFormat> {
        val extractor = MediaExtractor()
        return try {
            extractor.setDataSource(file.path)
            List(extractor.trackCount, extractor::getTrackFormat)
        } finally {
            extractor.release()
        }
    }
}
