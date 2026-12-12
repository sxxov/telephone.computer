package computer.telephone.media

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.media.MediaMuxer
import android.os.Build
import java.io.File

private const val MP4 = "video/mp4"
private const val FALLBACK_FRAME_RATE = 30
private const val BITS_PER_PIXEL_FRAME = 0.15
private const val HALF_TURN_DEGREES = 180

internal fun prepareVideo(
    source: File,
    accepts: Accepts,
    previews: Previews,
    outputs: Outputs,
): Preparation {
    if (!accepts.admits(MP4) || accepts.maxWidth < 2 || accepts.maxHeight < 2) {
        return Preparation.Refused(Refusal.NOT_CONVERTIBLE)
    }
    return readMedia(source) { video ->
        val index = video.findTrack("video") ?: return@readMedia Preparation.Refused(Refusal.NOT_CONVERTIBLE)
        val format = video.getTrackFormat(index)
        if (!format.containsKey(MediaFormat.KEY_DURATION)) return@readMedia Preparation.Refused(Refusal.NOT_CONVERTIBLE)
        if (format.getLong(MediaFormat.KEY_DURATION) / MICROS_PER_MILLI > accepts.maxDurationMs) {
            return@readMedia Preparation.Refused(Refusal.TOO_LONG)
        }
        val rotation = format.readInteger(MediaFormat.KEY_ROTATION, 0)
        val width = format.getInteger(MediaFormat.KEY_WIDTH)
        val height = format.getInteger(MediaFormat.KEY_HEIGHT)
        val shown = if (rotation % HALF_TURN_DEGREES == 0) Frame(width, height) else Frame(height, width)
        val frame = shown.shrinkToFit(accepts.maxWidth, accepts.maxHeight)
        val rate = format.readInteger(MediaFormat.KEY_FRAME_RATE, FALLBACK_FRAME_RATE)
        val target =
            chooseVideoEncoder(frame, rate.coerceAtLeast(1), rotation)
                ?: return@readMedia Preparation.Refused(Refusal.NOT_CONVERTIBLE)
        val file = outputs.createFile("mp4")
        format.setInteger(MediaFormat.KEY_ROTATION, 0)
        video.selectTrack(index)
        val encoded =
            readVideoAudio(source, outputs) { audio ->
                encodeVideo(Track(video, format), target, audio, file, outputs::checkActive)
            }
        if (encoded != true) return@readMedia Preparation.Refused(Refusal.NOT_CONVERTIBLE)
        readPreparedVideo(file, target.frame, accepts, previews, outputs)
    } ?: Preparation.Refused(Refusal.NOT_CONVERTIBLE)
}

private fun MediaFormat.readInteger(
    key: String,
    fallback: Int,
): Int = if (containsKey(key)) getInteger(key) else fallback

internal class VideoEncoder(
    val name: String,
    val format: MediaFormat,
    val frame: Frame,
    val rotation: Int,
)

private fun chooseVideoEncoder(
    frame: Frame,
    rate: Int,
    rotation: Int,
): VideoEncoder? {
    val mime = MediaFormat.MIMETYPE_VIDEO_AVC
    val color = MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface
    for (codec in MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos) {
        val video = selectVideoCapabilities(codec, mime, color) ?: continue
        val aligned = frame.roundDown(video.widthAlignment, video.heightAlignment)
        if (video.areSizeAndRateSupported(aligned.width, aligned.height, rate.toDouble())) {
            val format = planVideoFormat(mime, aligned, rate, color, video)
            if (codec
                    .getCapabilitiesForType(
                        mime,
                    ).isFormatSupported(format)
            ) {
                return VideoEncoder(codec.name, format, aligned, rotation)
            }
        }
    }
    return null
}

private fun selectVideoCapabilities(
    codec: MediaCodecInfo,
    mime: String,
    color: Int,
): MediaCodecInfo.VideoCapabilities? {
    if (!codec.isEncoder || mime !in codec.supportedTypes) return null
    val capabilities = codec.getCapabilitiesForType(mime)
    return capabilities.videoCapabilities.takeIf { color in capabilities.colorFormats }
}

private fun planVideoFormat(
    mime: String,
    aligned: Frame,
    rate: Int,
    color: Int,
    video: MediaCodecInfo.VideoCapabilities,
): MediaFormat {
    val format = MediaFormat.createVideoFormat(mime, aligned.width, aligned.height)
    val bitRate = (aligned.width.toDouble() * aligned.height * rate * BITS_PER_PIXEL_FRAME).toInt()
    format.setInteger(MediaFormat.KEY_COLOR_FORMAT, color)
    format.setInteger(MediaFormat.KEY_BIT_RATE, video.bitrateRange.clamp(bitRate))
    format.setInteger(MediaFormat.KEY_FRAME_RATE, rate)
    format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
    return format
}

private fun <T> readVideoAudio(
    source: File,
    outputs: Outputs,
    use: (Track?) -> T,
): T? =
    readMedia(source) { media ->
        val index = media.findTrack("audio") ?: return@readMedia use(null)
        val format = media.getTrackFormat(index)
        media.selectTrack(index)
        if (format.getString(MediaFormat.KEY_MIME) == MediaFormat.MIMETYPE_AUDIO_AAC) {
            use(Track(media, format))
        } else {
            val aac = writeAac(Track(media, format), outputs) ?: return@readMedia null
            readMedia(aac) { converted ->
                val track = checkNotNull(converted.findTrack("audio"))
                converted.selectTrack(track)
                use(Track(converted, converted.getTrackFormat(track)))
            }
        }
    }

private fun encodeVideo(
    source: Track,
    target: VideoEncoder,
    audio: Track?,
    file: File,
    active: () -> Unit,
): Boolean {
    val decoder = MediaCodecList(MediaCodecList.REGULAR_CODECS).findDecoderForFormat(source.format) ?: return false
    MediaCodec.createByCodecName(target.name).useCodec { encoder ->
        encoder.configure(target.format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        val surface = encoder.createInputSurface()
        try {
            encoder.start()
            MuxedTrack(file, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4, audio?.format).use { muxer ->
                val samples = EncodedSamples(encoder, muxer)
                useFrameSurface(surface, target) { frames ->
                    MediaCodec.createByCodecName(decoder).useCodec { codec ->
                        codec.configure(source.format, frames.surface, null, 0)
                        codec.start()
                        renderFrames(source.media, codec, frames, samples, active)
                    }
                }
                if (audio != null) muxer.copyOtherTrack(audio.media, active)
                muxer.finish()
            }
        } finally {
            surface.release()
        }
    }
    return true
}

private fun renderFrames(
    source: MediaExtractor,
    decoder: MediaCodec,
    frames: FrameSurface,
    samples: EncodedSamples,
    active: () -> Unit,
) {
    var inputEnded = false
    var decoded = false
    val info = MediaCodec.BufferInfo()
    while (!samples.ended) {
        active()
        samples.read(if (decoded) CODEC_POLL_US else 0L)
        if (!decoded) {
            if (!inputEnded) inputEnded = source.sendSample(decoder)
            val index = decoder.dequeueOutputBuffer(info, CODEC_POLL_US)
            if (index < 0) continue
            val draw = info.size > 0
            decoder.releaseOutputBuffer(index, draw)
            if (draw) frames.draw(info.presentationTimeUs, active)
            decoded = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
            if (decoded) samples.encoder.signalEndOfInputStream()
        }
    }
}

private fun readPreparedVideo(
    file: File,
    frame: Frame,
    accepts: Accepts,
    previews: Previews,
    outputs: Outputs,
): Preparation {
    val bytes = file.length()
    if (bytes > accepts.maxBytes) return Preparation.Refused(Refusal.TOO_LARGE)
    val media = MediaMetadataRetriever()
    try {
        file.inputStream().use { media.setDataSource(it.fd) }
        val duration = checkNotNull(media.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)).toLong()
        return if (duration > accepts.maxDurationMs) {
            Preparation.Refused(Refusal.TOO_LONG)
        } else {
            val thumbnail =
                if (previews.thumbnailSide >
                    0
                ) {
                    readVideoThumbnail(media, frame, previews.thumbnailSide, outputs)
                } else {
                    null
                }
            Preparation.Prepared(PreparedFile(file, MP4, frame, duration, byteArrayOf(), thumbnail))
        }
    } finally {
        media.release()
    }
}

private fun readVideoThumbnail(
    media: MediaMetadataRetriever,
    frame: Frame,
    side: Int,
    outputs: Outputs,
): File? {
    val size = frame.shrinkToFit(side, side)
    val option = MediaMetadataRetriever.OPTION_CLOSEST
    val image =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            media.getScaledFrameAtTime(0L, option, size.width, size.height)
        } else {
            media.getFrameAtTime(0L, option)
        }
    checkNotNull(image)
    try {
        return writeThumbnail(image, side, outputs)
    } finally {
        image.recycle()
    }
}
