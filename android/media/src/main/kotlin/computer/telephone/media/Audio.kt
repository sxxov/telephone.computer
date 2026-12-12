package computer.telephone.media

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMuxer
import android.os.Build
import android.webkit.MimeTypeMap
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder

private const val OGG_OPUS = "audio/ogg; codecs=opus"
private const val M4A = "audio/mp4"
private const val M4A_ALIAS = "audio/x-m4a"
private const val OPUS_RATE = 48_000
private const val VOICE_BIT_RATE_PER_CHANNEL = 32_000
private const val AAC_BIT_RATE_PER_CHANNEL = 96_000

internal fun prepareAudio(
    source: File,
    sourceMime: String?,
    accepts: Accepts,
    waveformBars: Int?,
    outputs: Outputs,
): Preparation =
    readMedia(source) { media ->
        val index = media.findTrack("audio") ?: return@readMedia Preparation.Refused(Refusal.NOT_CONVERTIBLE)
        val format = media.getTrackFormat(index)
        if (media.findTrack("video") != null || !format.containsKey(MediaFormat.KEY_DURATION)) {
            return@readMedia Preparation.Refused(Refusal.NOT_CONVERTIBLE)
        }
        val durationUs = format.getLong(MediaFormat.KEY_DURATION)
        val durationMs = durationUs / MICROS_PER_MILLI
        if (durationMs > accepts.maxDurationMs) return@readMedia Preparation.Refused(Refusal.TOO_LONG)
        media.selectTrack(index)
        val track = Track(media, format)
        val acceptedSource = chooseAudioMime(sourceMime, format, accepts)
        val waveform = waveformBars?.let { Waveform(it, durationUs) }
        if (acceptedSource == null) {
            prepareOpus(track, accepts, durationMs, waveform, outputs)
        } else {
            copyAudio(source, acceptedSource, accepts, outputs).let { file ->
                if (file == null) {
                    Preparation.Refused(Refusal.TOO_LARGE)
                } else {
                    if (waveform != null) decodePcm(media, format, outputs::checkActive, waveform::measure)
                    describeAudio(file, acceptedSource, durationMs, waveform)
                }
            }
        }
    } ?: Preparation.Refused(Refusal.NOT_CONVERTIBLE)

private fun copyAudio(
    source: File,
    mime: String,
    accepts: Accepts,
    outputs: Outputs,
): File? {
    if (source.length() > accepts.maxBytes) return null
    val extension = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime.substringBefore(';')) ?: "audio"
    val file = outputs.createFile(extension)
    val fits =
        source.inputStream().use { input ->
            file.outputStream().use { copyBytes(input, it, accepts.maxBytes, outputs::checkActive) }
        }
    return file.takeIf { fits }
}

private fun prepareOpus(
    track: Track,
    accepts: Accepts,
    durationMs: Long,
    waveform: Waveform?,
    outputs: Outputs,
): Preparation {
    if (waveform == null || !accepts.admits(OGG_OPUS)) {
        return Preparation.Refused(Refusal.NOT_CONVERTIBLE)
    }
    val file = writeOpus(track, waveform, outputs)
    return when {
        file == null -> Preparation.Refused(Refusal.NOT_CONVERTIBLE)
        file.length() > accepts.maxBytes -> Preparation.Refused(Refusal.TOO_LARGE)
        else -> describeAudio(file, OGG_OPUS, durationMs, waveform)
    }
}

private fun describeAudio(
    file: File,
    mime: String,
    durationMs: Long,
    waveform: Waveform?,
): Preparation =
    Preparation.Prepared(PreparedFile(file, mime, null, durationMs, waveform?.normalize() ?: byteArrayOf(), null))

private fun chooseAudioMime(
    source: String?,
    track: MediaFormat,
    accepts: Accepts,
): String? =
    when (source) {
        M4A, M4A_ALIAS -> {
            accepts.chooseMimeType(M4A, M4A_ALIAS)
        }

        "audio/ogg", "application/ogg" -> {
            if (track.getString(MediaFormat.KEY_MIME) == MediaFormat.MIMETYPE_AUDIO_OPUS) {
                accepts.chooseMimeType(OGG_OPUS, source)
            } else {
                accepts.chooseMimeType(source)
            }
        }

        null -> {
            null
        }

        else -> {
            if (source.startsWith("audio/")) accepts.chooseMimeType(source) else null
        }
    }

private fun writeOpus(
    source: Track,
    waveform: Waveform,
    outputs: Outputs,
): File? {
    val channels = source.format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || channels !in 1..2) return null
    val target = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_OPUS, OPUS_RATE, channels)
    target.setInteger(MediaFormat.KEY_BIT_RATE, VOICE_BIT_RATE_PER_CHANNEL * channels)
    return writeAudio(source, AudioEncoder(target, "ogg", MediaMuxer.OutputFormat.MUXER_OUTPUT_OGG), outputs, waveform)
}

internal fun writeAac(
    source: Track,
    outputs: Outputs,
): File? {
    val channels = source.format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
    val sampleRate = source.format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
    val target = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, sampleRate, channels)
    target.setInteger(MediaFormat.KEY_BIT_RATE, AAC_BIT_RATE_PER_CHANNEL * channels)
    target.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
    return writeAudio(source, AudioEncoder(target, "m4a", MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4), outputs)
}

private class AudioEncoder(
    val format: MediaFormat,
    val extension: String,
    val container: Int,
)

private fun writeAudio(
    source: Track,
    target: AudioEncoder,
    outputs: Outputs,
    waveform: Waveform? = null,
): File? {
    val format = target.format
    val encoder = MediaCodecList(MediaCodecList.REGULAR_CODECS).findEncoderForFormat(format) ?: return null
    val file = outputs.createFile(target.extension)
    val pcm = Pcm(format.getInteger(MediaFormat.KEY_SAMPLE_RATE), format.getInteger(MediaFormat.KEY_CHANNEL_COUNT))
    MediaCodec.createByCodecName(encoder).useCodec { codec ->
        codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        codec.start()
        MuxedTrack(file, target.container).use { muxer ->
            val encoded = EncodedSamples(codec, muxer)
            writePcm(source, PcmWriter(encoded, pcm, outputs::checkActive), pcm, outputs::checkActive, waveform)
            muxer.finish()
        }
    }
    return file
}

private fun writePcm(
    source: Track,
    writer: PcmWriter,
    target: Pcm,
    active: () -> Unit,
    waveform: Waveform?,
) {
    var input: Pcm? = null
    var resampler: Resampler? = null
    decodePcm(source.media, source.format, active) { samples, pcm ->
        check(pcm.channels == target.channels)
        if (input == null) {
            input = pcm
            resampler = Resampler(pcm, target.sampleRate)
        }
        check(input == pcm)
        waveform?.measure(samples.duplicate(), pcm)
        checkNotNull(resampler).convert(samples, writer::writeFrame)
    }
    writer.finish()
}

private class PcmWriter(
    private val samples: EncodedSamples,
    private val format: Pcm,
    private val active: () -> Unit,
) {
    private val encoder = samples.encoder
    private var index = -1
    private var input: ByteBuffer? = null
    private var frames = 0L

    fun writeFrame(frame: ShortArray) {
        val bytes = frame.size * Short.SIZE_BYTES
        if (input == null) acquireBuffer()
        if (checkNotNull(input).remaining() < bytes) {
            queueBuffer(0)
            acquireBuffer()
        }
        val buffer = checkNotNull(input)
        frame.forEach { buffer.putShort(it) }
    }

    fun finish() {
        if (input == null) acquireBuffer()
        queueBuffer(MediaCodec.BUFFER_FLAG_END_OF_STREAM)
        while (!samples.ended) {
            active()
            samples.read(CODEC_POLL_US)
        }
    }

    private fun acquireBuffer() {
        while (index < 0) {
            active()
            samples.read(0L)
            index = encoder.dequeueInputBuffer(CODEC_POLL_US)
        }
        input =
            checkNotNull(encoder.getInputBuffer(index)).apply {
                clear()
                order(ByteOrder.nativeOrder())
            }
    }

    private fun queueBuffer(flags: Int) {
        val size = checkNotNull(input).position()
        val timeUs = frames * MICROS_PER_SECOND / format.sampleRate
        encoder.queueInputBuffer(index, 0, size, timeUs, flags)
        frames += size / (format.channels * Short.SIZE_BYTES)
        index = -1
        input = null
    }
}
