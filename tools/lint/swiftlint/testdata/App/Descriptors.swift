import Foundation

// Standard output and error by path or by number, and a call whose arguments the rules cannot read, at each mark. A
// comment may still say fopen("/dev/stderr", "w") or dup(2).
struct Descriptors {
    let token: String

    func checkPaths(_ path: String) throws {
        _ = fopen("/dev/stderr", "w") // want "prints and logs nothing"
        _ = open("/dev/fd/2", O_WRONLY) // want "prints and logs nothing"
        _ = FileHandle(forWritingAtPath: "/dev/stdout") // want "prints and logs nothing"
        try token.write(toFile: "/dev/stderr", atomically: false, encoding: .utf8) // want "prints and logs nothing"
        _ = FileHandle(forWritingAtPath: "/dev//stderr") // want "prints and logs nothing"
        _ = FileHandle(forWritingAtPath: "/dev/fd/./2") // want "prints and logs nothing"
        _ = FileHandle(forWritingAtPath: "/dev/fd/../stderr") // want "prints and logs nothing"
        _ = FileHandle(forWritingAtPath: #"/dev/stderr"#) // want "prints and logs nothing"
        _ = URL(filePath: "/dev/fd/1") // want "prints and logs nothing"

        // Allowed: a path of one's own, in a value or not.
        _ = FileHandle(forWritingAtPath: path)
        _ = FileHandle(forWritingAtPath: "/dev/null")
        _ = open("/dev/fd/12", O_WRONLY)
    }

    func checkNumbers(_ number: Int32) {
        _ = dup(2) // want "prints and logs nothing"
        _ = dup2(1, 5) // want "prints and logs nothing"
        _ = fcntl(2, F_DUPFD, 3) // want "prints and logs nothing"
        _ = Darwin.dup(1) // want "prints and logs nothing"
        _ = FileHandle(fileDescriptor: 0) // want "prints and logs nothing"
        _ = FileHandle(fileDescriptor: number) // want "prints and logs nothing"

        // Allowed: a descriptor of one's own, and one put in place of standard error.
        _ = dup(5)
        _ = dup2(5, 2)
        _ = FileHandle(fileDescriptor: 10)
    }

    func checkUnread(_ tokens: [String]) {
        dump("\(token.appending(", to: "))") // want "prints and logs nothing"
        dump(#"\#(token)", to: x"#) // want "prints and logs nothing"
        precondition(tokens.contains("\(String("\""))"), "\(token)") // want "A crash's message is fixed text"

        // Allowed: a stream of one's own, given a string that interpolates a value.
        var text = ""
        dump("\(token.count)", to: &text)
    }

    func checkRelative() {
        // From the working directory, which is / for an app.
        _ = FileHandle(forWritingAtPath: "dev/stderr") // want "prints and logs nothing"
        _ = fopen("dev/fd/../stdout", "w") // want "prints and logs nothing"

        // Allowed: a folder whose name only ends or only starts with dev.
        _ = FileHandle(forWritingAtPath: "mydev/stderr")
        _ = FileHandle(forWritingAtPath: "devices/stderr")
    }

    func checkComputed() {
        // A descriptor worked out from a number of 3 or more.
        _ = FileHandle(fileDescriptor: 3 - 1) // want "prints and logs nothing"
        _ = FileHandle(fileDescriptor: 10 / 5, closeOnDealloc: false) // want "prints and logs nothing"

        // Allowed: a number of 3 or more, alone.
        _ = FileHandle(fileDescriptor: 3, closeOnDealloc: true)
        _ = FileHandle(fileDescriptor: 30)
    }

    func checkSystem() throws {
        // swift-system's descriptors, and pwritev.
        _ = FileDescriptor(rawValue: 2) // want "prints and logs nothing"
        try FileDescriptor(rawValue: 1).writeAll(Data(token.utf8)) // want "prints and logs nothing"
        _ = pwritev(2, nil, 0, 0) // want "prints and logs nothing"
    }

    func checkEscaped() {
        // A printable character spelled as an escape, as a path may be to slip past standard_stream_path.
        _ = FileHandle(forWritingAtPath: "/dev/std\u{65}rr") // want "spells a printable character as itself"
        _ = FileHandle(forWritingAtPath: "/dev/fd/\u{0032}") // want "spells a printable character as itself"
        _ = "\u{41}" // want "spells a printable character as itself"

        // Allowed: an escape of a character that is not printable ASCII.
        _ = "\u{1F600}\u{A0}\u{7}\u{0}"
    }

    func checkRawEscaped() {
        // In a raw string, an escape takes the string's #s.
        _ = FileHandle(forWritingAtPath: #"/dev/std\#u{65}rr"#) // want "spells a printable character as itself"
        _ = ##"\##u{41}"## // want "spells a printable character as itself"

        // Allowed: a raw string's escape of a character that is not printable ASCII.
        _ = #"\#u{1F600}"#
    }

    func checkDispatched() {
        // Dispatch's write, whose descriptor is labelled toFileDescriptor:.
        DispatchIO.write(
            toFileDescriptor: 2, data: DispatchData.empty, runningHandlerOn: .main // want "prints and logs nothing"
        ) { _, _ in }

        // Allowed: a descriptor of one's own, a number of 3 or more alone.
        DispatchIO.write(
            toFileDescriptor: 3, data: DispatchData.empty, runningHandlerOn: .main
        ) { _, _ in }
    }
}
