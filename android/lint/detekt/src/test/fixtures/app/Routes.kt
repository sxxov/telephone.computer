package computer.telephone.app

import android.os.ParcelFileDescriptor
import android.os.ParcelFileDescriptor as Parcels // want "^PrintOrLog: import android.os.ParcelFileDescriptor as Parcels prints or logs: the app writes nothing to the device log$"
import android.os.ParcelFileDescriptor.adoptFd // want "^PrintOrLog: import android.os.ParcelFileDescriptor.adoptFd prints"
import java.io.File
import java.io.FileOutputStream
import java.lang.ProcessBuilder as Processes // want "^PrintOrLog: import java.lang.ProcessBuilder as Processes prints"

// Standard output and error reached by number or by path, and a process the app starts, which may write to the
// device log itself, at each mark. A comment may still say "/dev/stderr" or ParcelFileDescriptor.fromFd(2).
class Routes(
    private val token: String,
) {
    fun showLeak(
        path: String,
        number: Int,
    ) {
        FileOutputStream(ParcelFileDescriptor.fromFd(2).fileDescriptor).write(token.toByteArray()) // want "^PrintOrLog: ParcelFileDescriptor.fromFd\(2\).fileDescriptor prints"
        val out = android.os.ParcelFileDescriptor.adoptFd(1) // want "^PrintOrLog: android.os.ParcelFileDescriptor.adoptFd\(1\) prints"
        listOf(2).map(ParcelFileDescriptor::fromFd) // want "^PrintOrLog: ParcelFileDescriptor::fromFd prints"
        File("/dev/stderr").appendText(token) // want "^PrintOrLog: \x22/dev/stderr\x22 prints"
        File("/dev/stdout").appendText(token) // want "^PrintOrLog: \x22/dev/stdout\x22 prints"
        FileOutputStream("/dev/fd/2").write(token.toByteArray()) // want "^PrintOrLog: \x22/dev/fd/2\x22 prints"
        FileOutputStream("/proc/self/fd/1").write(token.toByteArray()) // want "^PrintOrLog: \x22/proc/self/fd/1\x22 prints"
        FileOutputStream("/proc/${android.os.Process.myPid()}/fd/2").write(token.toByteArray()) // want "^PrintOrLog: \x22/proc/\$\{android.os.Process.myPid\(\)\}/fd/2\x22 prints"
        File("/dev/std\u0065rr").appendText(token) // want "^PrintOrLog: \x22/dev/std\\u0065rr\x22 prints"
        File("""/dev/stderr""").appendText(token) // want "^PrintOrLog: \x22\x22\x22/dev/stderr\x22\x22\x22 prints"
        File("/dev//stderr").appendText(token) // want "^PrintOrLog: \x22/dev//stderr\x22 prints"
        File("/dev/fd/../stderr").appendText(token) // want "^PrintOrLog: \x22/dev/fd/../stderr\x22 prints"
        File("/proc/self/task/1/./fd/2").appendText(token) // want "^PrintOrLog: \x22/proc/self/task/1/./fd/2\x22 prints"
        Runtime.getRuntime().exec(arrayOf("log", token)) // want "^PrintOrLog: exec\(arrayOf\(\x22log\x22, token\)\) prints"
        val runtime = Runtime.getRuntime()
        runtime.exec("log $token") // want "^PrintOrLog: exec\(\x22log \$token\x22\) prints"
        listOf(token).map(runtime::exec) // want "^PrintOrLog: runtime::exec prints"
        with(runtime) { exec("log") } // want "^PrintOrLog: exec\(\x22log\x22\) prints"
        ProcessBuilder("log", token).inheritIO().start() // want "^PrintOrLog: ProcessBuilder\(\x22log\x22, token\).inheritIO\(\).start\(\) prints"
        val builder = java.lang.ProcessBuilder("log") // want "^PrintOrLog: java.lang.ProcessBuilder\(\x22log\x22\) prints"
        listOf(token).map(::ProcessBuilder) // want "^PrintOrLog: ::ProcessBuilder prints"

        // Found at their imports and typealias alone.
        adoptFd(2)
        Parcels.fromFd(1)
        Processes("log").start()
        Parcel.fromFd(2)

        // Allowed: a file or descriptor of one's own, by its path, number or type's name.
        File(path).appendText(token)
        File("/dev/null").appendText(token)
        FileOutputStream("/dev/fd/12").write(token.toByteArray())
        FileOutputStream("/proc/self/fd/$number").write(token.toByteArray())
        ParcelFileDescriptor.open(File(path), ParcelFileDescriptor.MODE_READ_ONLY)
    }
}

typealias Parcel = android.os.ParcelFileDescriptor // want "^PrintOrLog: typealias Parcel = android.os.ParcelFileDescriptor prints"

// A path relative to the working directory, which is / for an app, at each mark.
fun showRelative(token: String) {
    FileOutputStream("proc/self/fd/2").write(token.toByteArray()) // want "^PrintOrLog: \x22proc/self/fd/2\x22 prints"
    File("dev/fd/2").appendText(token) // want "^PrintOrLog: \x22dev/fd/2\x22 prints"
    File("dev/stderr").appendText(token) // want "^PrintOrLog: \x22dev/stderr\x22 prints"
    File("./dev/stdout").appendText(token) // want "^PrintOrLog: \x22./dev/stdout\x22 prints"

    // Allowed: a folder whose name only ends in dev, and one whose name only starts with it.
    File("mydev/stderr").appendText(token)
    File("devices/stderr").appendText(token)
}

// The app's process image replaced through android.system.Os, by a program that may write to the device log, at each
// mark.
fun showImages(token: String) {
    android.system.Os.execv("/system/bin/log", arrayOf("log", token)) // want "^PrintOrLog: execv\(\x22/system/bin/log\x22, arrayOf\(\x22log\x22, token\)\) prints"
    android.system.Os.execve("/system/bin/log", arrayOf("log", token), arrayOf()) // want "^PrintOrLog: execve\(\x22/system/bin/log\x22, arrayOf\(\x22log\x22, token\), arrayOf\(\)\) prints"
    val run: (String, Array<String>) -> Unit = android.system.Os::execv // want "^PrintOrLog: android.system.Os::execv prints"
}
