package computer.telephone.media

import computer.telephone.core.client.AttachmentKind
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.util.UUID

/**
 * The Android preparer writes only under the supplied, backup-excluded data directory.
 * The caller discards an unsent result and clears the directory once at launch, before attaching.
 */
class Preparer(
    dataDirectory: File,
) {
    private val directory = File(dataDirectory, "prepared")

    suspend fun prepare(
        pick: Pick,
        kind: AttachmentKind,
        accepting: Accepts,
        previewing: Previews,
    ): Preparation {
        var outputs: Outputs? = null
        var delivered = false
        return try {
            val result =
                withContext(Dispatchers.IO) {
                    val work = Outputs(File(directory, UUID.randomUUID().toString())) { ensureActive() }
                    outputs = work
                    val prepared = preparePick(pick, kind, accepting, previewing, work)
                    work.finish((prepared as? Preparation.Prepared)?.file)
                    prepared
                }
            delivered = true
            result
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: IOException) {
            null
        } catch (_: IllegalStateException) {
            null
        } catch (_: IllegalArgumentException) {
            null
        } catch (_: SecurityException) {
            null
        } finally {
            if (!delivered) withContext(Dispatchers.IO + NonCancellable) { outputs?.finish(null) }
        } ?: throw PreparationException()
    }

    suspend fun discard(prepared: PreparedFile) {
        withContext(Dispatchers.IO + NonCancellable) {
            if (prepared.file.parentFile?.parentFile == directory) {
                removeOutputs(checkNotNull(prepared.file.parentFile))
            }
        }
    }

    suspend fun clear() {
        withContext(Dispatchers.IO) { removeOutputs(directory) }
    }
}

private fun preparePick(
    pick: Pick,
    kind: AttachmentKind,
    accepts: Accepts,
    previews: Previews,
    outputs: Outputs,
): Preparation =
    if (kind == AttachmentKind.FILE) {
        prepareDocument(pick, accepts, outputs)
    } else {
        val source = if (accepts.mimeTypes.isEmpty()) null else stagePick(pick, outputs)
        if (source ==
            null
        ) {
            Preparation.Refused(Refusal.NOT_CONVERTIBLE)
        } else {
            pick.prepareMedia(source, kind, accepts, previews, outputs)
        }
    }

private fun stagePick(
    pick: Pick,
    outputs: Outputs,
): File? =
    when (pick) {
        is Pick.Local -> {
            pick.file
        }

        is Pick.Content -> {
            pick.open()?.use { input ->
                outputs.createFile("pick").also { file ->
                    file.outputStream().use { output -> copyBytes(input, output, Long.MAX_VALUE, outputs::checkActive) }
                }
            }
        }
    }

private fun Pick.prepareMedia(
    source: File,
    kind: AttachmentKind,
    accepts: Accepts,
    previews: Previews,
    outputs: Outputs,
): Preparation =
    when (kind) {
        AttachmentKind.IMAGE -> {
            preparePhoto(source, accepts, previews, outputs)
        }

        AttachmentKind.VIDEO -> {
            prepareVideo(source, accepts, previews, outputs)
        }

        AttachmentKind.AUDIO, AttachmentKind.VOICE -> {
            val bars = if (kind == AttachmentKind.VOICE) previews.waveformBars else null
            prepareAudio(source, readMimeType(), accepts, bars, outputs)
        }

        AttachmentKind.FILE -> {
            error("Document already handled")
        }
    }

// Platform and picker exceptions can include a source path.
class PreparationException internal constructor() : IOException("Could not prepare attachment")
