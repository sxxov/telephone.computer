package computer.telephone.media

import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMuxer
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer

internal const val CODEC_POLL_US = 10_000L
internal const val MICROS_PER_MILLI = 1_000L
internal const val MICROS_PER_SECOND = 1_000_000L

internal fun <T> readMedia(
    source: File,
    read: (MediaExtractor) -> T,
): T? {
    val media = MediaExtractor()
    return try {
        source.inputStream().use { input ->
            try {
                media.setDataSource(input.fd)
            } catch (_: IOException) {
                return null
            }
        }
        read(media)
    } finally {
        media.release()
    }
}

internal fun MediaExtractor.findTrack(type: String): Int? =
    (0 until trackCount).firstOrNull { index ->
        getTrackFormat(index).getString(MediaFormat.KEY_MIME)?.startsWith("$type/") == true
    }

internal class Track(
    val media: MediaExtractor,
    val format: MediaFormat,
)

internal fun MediaExtractor.sendSample(codec: MediaCodec): Boolean {
    val index = codec.dequeueInputBuffer(0L)
    if (index < 0) return false
    val buffer = checkNotNull(codec.getInputBuffer(index))
    val count = readSampleData(buffer, 0)
    if (count < 0) {
        codec.queueInputBuffer(index, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
    } else {
        codec.queueInputBuffer(index, 0, count, sampleTime, 0)
        advance()
    }
    return count < 0
}

internal inline fun <T> MediaCodec.useCodec(block: (MediaCodec) -> T): T =
    try {
        block(this)
    } finally {
        release()
    }

internal class MuxedTrack(
    file: File,
    outputFormat: Int,
    private val otherFormat: MediaFormat? = null,
) : AutoCloseable {
    private val muxer = MediaMuxer(file.path, outputFormat)
    private var primaryTrack = -1
    private var otherTrack = -1
    private var started = false

    fun start(format: MediaFormat) {
        otherFormat?.let { otherTrack = muxer.addTrack(it) }
        primaryTrack = muxer.addTrack(format)
        muxer.start()
        started = true
    }

    fun write(
        buffer: ByteBuffer,
        info: MediaCodec.BufferInfo,
    ) {
        muxer.writeSampleData(primaryTrack, buffer, info)
    }

    fun copyOtherTrack(
        source: MediaExtractor,
        active: () -> Unit,
    ) {
        val info = MediaCodec.BufferInfo()
        val maximum = checkNotNull(otherFormat).getInteger(MediaFormat.KEY_MAX_INPUT_SIZE)
        val sample = ByteBuffer.allocateDirect(maximum)
        while (source.sampleTrackIndex != -1) {
            active()
            val timeUs = source.sampleTime
            // MP4 edit lists can place AAC priming samples before playback starts.
            if (timeUs >= 0L) {
                sample.clear()
                val count = source.readSampleData(sample, 0)
                check(count >= 0)
                val sync = source.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0
                info.set(0, count, timeUs, if (sync) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0)
                muxer.writeSampleData(otherTrack, sample, info)
            }
            source.advance()
        }
    }

    fun finish() {
        if (started) {
            started = false
            muxer.stop()
        }
    }

    override fun close() {
        try {
            finish()
        } finally {
            muxer.release()
        }
    }
}

internal class EncodedSamples(
    val encoder: MediaCodec,
    private val output: MuxedTrack,
) {
    private val info = MediaCodec.BufferInfo()
    var ended = false
        private set

    fun read(timeoutUs: Long) {
        val index = encoder.dequeueOutputBuffer(info, timeoutUs)
        if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) output.start(encoder.outputFormat)
        if (index >= 0) writeSample(index)
    }

    private fun writeSample(index: Int) {
        try {
            if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                output.write(checkNotNull(encoder.getOutputBuffer(index)), info)
            }
            ended = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
        } finally {
            encoder.releaseOutputBuffer(index, false)
        }
    }
}
