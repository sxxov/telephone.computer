package computer.telephone.connectors.attachments

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File

/**
 * Platform calls that hand an attachment's copy to the system's viewer and
 * remove the copies (NU-08, contracts/native/attachment.ts). The app copies a
 * file out of its protected attachment cache into one folder of its cache
 * directory, under a name with the right extension, and asks for that copy to be
 * opened. The copy goes to the other app through [AttachmentFileProvider],
 * whose paths (res/xml/attachment_file_paths.xml) name only that folder, with
 * read access for that one app and that one intent. Nothing here reads the
 * file, logs its name or sends it anywhere.
 */
object AttachmentFiles {
    /** The folder of the cache directory the copies live in (ATTACHMENT_COPIES_FOLDER); the paths file names it too. */
    private const val COPIES_FOLDER = "attachment-copies"

    /** The provider's authority, which the manifest writes as `${applicationId}.attachments`. */
    private fun authority(context: Context): String = "${context.packageName}.attachments"

    /** Removes the folder of copies; true when it is gone (a folder never made is gone). */
    fun clearCopies(context: Context): Boolean {
        val folder = File(context.cacheDir, COPIES_FOLDER)
        return !folder.exists() || folder.deleteRecursively()
    }

    /** Answers one of the attachment calls with its encoded response. */
    fun call(
        context: Context,
        activity: Activity?,
        method: String,
        request: String,
    ): String =
        when (method) {
            "openFile" -> open(context, activity, JSONObject(request))
            "clearAttachmentCopies" -> JSONObject().put("cleared", clearCopies(context)).toString()
            else -> throw IllegalArgumentException("Unsupported platform call")
        }

    /**
     * Opens the copy through the system's chooser of the apps that open its
     * type, with read access for the app chosen. `unsupported` when the phone has
     * no chooser to start. A file outside the copies folder is refused: the provider
     * only knows that folder, so `getUriForFile` throws for any other.
     */
    private fun open(
        context: Context,
        activity: Activity?,
        request: JSONObject,
    ): String {
        val path = requireNotNull(Uri.parse(request.getString("uri")).path) { "A file URI has a path" }
        val uri = FileProvider.getUriForFile(context, authority(context), File(path))
        val mime = if (request.isNull("mime")) context.contentResolver.getType(uri) ?: "*/*" else request.getString("mime")
        val view =
            Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, mime)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        // The chooser carries the read grant to the app the person picks.
        val chooser = Intent.createChooser(view, null)
        // Without an activity to start from, the chooser starts its own task.
        if (activity == null) chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return try {
            (activity ?: context).startActivity(chooser)
            JSONObject().put("outcome", "shown").toString()
        } catch (error: ActivityNotFoundException) {
            JSONObject().put("outcome", "unsupported").toString()
        }
    }
}
