package computer.telephone.media

import android.content.ContentResolver
import android.net.Uri
import android.webkit.MimeTypeMap
import java.io.File
import java.io.InputStream
import java.util.Locale

/** A file the app has or a content URI the picker granted. The preparer borrows both. */
sealed interface Pick {
    class Local(
        val file: File,
    ) : Pick

    class Content(
        val resolver: ContentResolver,
        val uri: Uri,
    ) : Pick
}

internal fun Pick.open(): InputStream? =
    when (this) {
        is Pick.Local -> file.inputStream()
        is Pick.Content -> resolver.openInputStream(uri)
    }

internal fun Pick.readMimeType(): String? =
    when (this) {
        is Pick.Local -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase(Locale.ROOT))
        is Pick.Content -> resolver.getType(uri)
    }
