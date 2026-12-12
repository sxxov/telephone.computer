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
        } catch (_: RuntimeException) {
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
    when (kind) {
        AttachmentKind.FILE -> {
            prepareDocument(pick, accepts, outputs)
        }

        AttachmentKind.IMAGE -> {
            stagePick(pick, outputs)?.let { preparePhoto(it, accepts, previews, outputs) }
        }

        AttachmentKind.VIDEO -> {
            stagePick(pick, outputs)?.let { prepareVideo(it, accepts, previews, outputs) }
        }

        AttachmentKind.AUDIO, AttachmentKind.VOICE -> {
            stagePick(pick, outputs)?.let { source ->
                val audio = AudioSource(source, pick.readMimeType())
                prepareAudio(audio, accepts, kind == AttachmentKind.VOICE, previews, outputs)
            }
        }
    } ?: Preparation.Refused(Refusal.NOT_CONVERTIBLE)

private fun stagePick(
    pick: Pick,
    outputs: Outputs,
): File? =
    when (pick) {
        is Pick.Local -> {
            pick.file
        }

        is Pick.Content -> {
            pick.open()?.use { input -> outputs.copyFile(input, "pick", Long.MAX_VALUE) }
        }
    }

// Platform and picker exceptions can include a source path.
class PreparationException internal constructor() : IOException("Could not prepare attachment")
