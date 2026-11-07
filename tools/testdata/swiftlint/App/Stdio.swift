import Foundation

// Standard output and error, and syslog, written straight to, at each mark: Foundation alone brings every name below.
// A comment may still say fputs(token, stderr), and a string may hold "/dev/stderr".
struct Stdio {
    let token: String

    func leak(_ handle: FileHandle) {
        FileHandle.standardError.write(Data(token.utf8)) // want "prints and logs nothing"
        FileHandle.standardOutput.write(Data(token.utf8)) // want "prints and logs nothing"
        FileHandle(fileDescriptor: 2).write(Data(token.utf8)) // want "prints and logs nothing"
        fputs(token, stderr) // want "prints and logs nothing"
        fputs(token, stdout) // want "prints and logs nothing"
        fputs(token, __stderrp) // want "prints and logs nothing"
        _ = fdopen(2, "w") // want "prints and logs nothing"
        puts(token) // want "prints and logs nothing"
        putchar(65) // want "prints and logs nothing"
        perror(token) // want "prints and logs nothing"
        herror(token) // want "prints and logs nothing"
        psignal(1, token) // want "prints and logs nothing"
        _ = token.withCString { write(STDERR_FILENO, $0, strlen($0)) } // want "prints and logs nothing"
        _ = token.withCString { write(2, $0, strlen($0)) } // want "prints and logs nothing"
        _ = token.withCString { Darwin.write(1, $0, strlen($0)) } // want "prints and logs nothing"
        _ = token.withCString { pwrite(2, $0, strlen($0), 0) } // want "prints and logs nothing"
        _ = withVaList([token]) { vsyslog(LOG_ERR, "%s", $0) } // want "prints and logs nothing"
        _ = withVaList([token]) { vprintf("%s", $0) } // want "prints and logs nothing"
        _ = withVaList([token]) { vdprintf(2, "%s", $0) } // want "prints and logs nothing"
        _ = withVaList([token]) { vwarnx("%s", $0) } // want "prints and logs nothing"
        CFShow(token as CFString) // want "prints and logs nothing"
        CFShowStr(token as CFString) // want "prints and logs nothing"

        // dump into a stream of its own is allowed; one that writes to standard error is found where it writes.
        var stream = StandardError()
        dump(self, to: &stream)

        // Allowed: a handle of one's own, and a descriptor that is not 1 or 2.
        handle.write(Data(token.utf8))
        _ = FileHandle(fileDescriptor: 3)
    }
}

// A stream of dump's own, which writes to standard error.
struct StandardError: TextOutputStream {
    func write(_ text: String) {
        FileHandle.standardError.write(Data(text.utf8)) // want "prints and logs nothing"
    }
}
