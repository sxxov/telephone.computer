package computer.telephone.media

import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.ShortBuffer
import kotlin.math.abs
import kotlin.math.roundToInt

private const val WAVEFORM_MAX = 255.0

internal data class Pcm(
    val sampleRate: Int,
    val channels: Int,
)

internal fun decodePcm(
    source: MediaExtractor,
    format: MediaFormat,
    active: () -> Unit,
    consume: (ShortBuffer, Pcm) -> Unit,
) {
    format.setInteger(MediaFormat.KEY_PCM_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
    MediaCodec.createDecoderByType(checkNotNull(format.getString(MediaFormat.KEY_MIME))).useCodec { decoder ->
        decoder.configure(format, null, null, 0)
        decoder.start()
        var inputEnded = false
        val info = MediaCodec.BufferInfo()
        while (true) {
            active()
            if (!inputEnded) inputEnded = source.sendSample(decoder)
            val index = decoder.dequeueOutputBuffer(info, CODEC_POLL_US)
            if (index < 0) continue
            try {
                if (info.size > 0) {
                    val output = decoder.getOutputFormat(index)
                    val pcm =
                        Pcm(
                            output.getInteger(MediaFormat.KEY_SAMPLE_RATE),
                            output.getInteger(MediaFormat.KEY_CHANNEL_COUNT),
                        )
                    val buffer = checkNotNull(decoder.getOutputBuffer(index))
                    consume(buffer.order(ByteOrder.nativeOrder()).asShortBuffer(), pcm)
                }
            } finally {
                decoder.releaseOutputBuffer(index, false)
            }
            if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return
        }
    }
}

internal class Waveform(
    bars: Int,
    private val durationUs: Long,
) {
    private val peaks = IntArray(bars.coerceAtLeast(0))
    private var frames = 0L

    fun measure(
        samples: ShortBuffer,
        pcm: Pcm,
    ) {
        if (peaks.isEmpty()) return
        val totalFrames = (durationUs * pcm.sampleRate / MICROS_PER_SECOND).coerceAtLeast(1L)
        while (samples.remaining() >= pcm.channels) {
            val bar = (frames * peaks.size / totalFrames).coerceAtMost(peaks.lastIndex.toLong()).toInt()
            repeat(pcm.channels) { peaks[bar] = maxOf(peaks[bar], abs(samples.get().toInt())) }
            frames++
        }
    }

    fun normalize(): ByteArray {
        val loudest = peaks.maxOrNull() ?: 0
        return ByteArray(peaks.size) { index ->
            if (loudest == 0) 0 else (peaks[index] * WAVEFORM_MAX / loudest).roundToInt().toByte()
        }
    }
}

/** Carries a sample and its fractional position across decoder buffers when the encoder needs another rate. */
internal class Resampler(
    private val input: Pcm,
    private val targetRate: Int,
) {
    private val previous = ShortArray(input.channels)
    private val current = ShortArray(input.channels)
    private val frame = ShortArray(input.channels)
    private var inputFrames = 0L
    private var outputFrames = 0L

    fun convert(
        samples: ShortBuffer,
        output: (ShortArray) -> Unit,
    ) {
        while (samples.remaining() >= input.channels) {
            samples.get(current)
            val position = inputFrames * targetRate
            while (outputFrames * input.sampleRate <= position) {
                val remainder = position - outputFrames * input.sampleRate
                for (channel in frame.indices) {
                    val from = current[channel].toInt()
                    val difference = previous[channel] - from
                    frame[channel] = (from + difference * remainder / targetRate).toShort()
                }
                output(frame)
                outputFrames++
            }
            current.copyInto(previous)
            inputFrames++
        }
    }
}
