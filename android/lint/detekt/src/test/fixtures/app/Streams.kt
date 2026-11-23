package computer.telephone.app

import android.system.Os
import java.io.FileDescriptor
import java.io.FileDescriptor as Descriptor // want "^PrintOrLog: import java.io.FileDescriptor as Descriptor prints or logs: the app writes nothing to the device log$"
import java.io.FileDescriptor.err // want "^PrintOrLog: import java.io.FileDescriptor.err prints"
import java.io.FileOutputStream

// Standard output and error, written straight to, at each mark: once the core is loaded, gomobile redirects both to
// logcat. A comment may still say FileDescriptor.err.
class Streams(
    private val token: String,
) {
    fun showLeak(file: FileDescriptor) {
        FileOutputStream(FileDescriptor.err).write(token.toByteArray()) // want "^PrintOrLog: FileDescriptor.err prints"
        FileOutputStream(FileDescriptor.out).write(token.toByteArray()) // want "^PrintOrLog: FileDescriptor.out prints"
        FileOutputStream(java.io.FileDescriptor.err).write(token.toByteArray()) // want "^PrintOrLog: java.io.FileDescriptor.err prints"
        Os.write(FileDescriptor.err, token.toByteArray(), 0, token.length) // want "^PrintOrLog: FileDescriptor.err prints"
        val standardError = FileDescriptor.err // want "^PrintOrLog: FileDescriptor.err prints"
        FileOutputStream(standardError).write(token.toByteArray())

        // Found at their imports and typealias alone.
        FileOutputStream(err).write(token.toByteArray())
        FileOutputStream(Descriptor.out).write(token.toByteArray())
        FileOutputStream(Descriptors.err).write(token.toByteArray())

        // Allowed: a descriptor of one's own, by the type's name.
        FileOutputStream(file).write(token.toByteArray())
        check(FileDescriptor().valid().not())
    }
}

typealias Descriptors = java.io.FileDescriptor // want "^PrintOrLog: typealias Descriptors = java.io.FileDescriptor prints"
