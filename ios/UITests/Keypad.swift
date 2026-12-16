import Foundation

/// Keypad is the replay account's phone keypad (core/replay/account), on the Simulator's loopback, which is this Mac's:
/// a journey asks it one line and reads its one answer line, as a person asks the phone its number or types on it the
/// code the app shows. The journey task gives the runner the port (mise.toml's JOURNEY_KEYPAD_PORT) as
/// TEST_RUNNER_JOURNEY_KEYPAD_PORT, which the runner reads without its prefix, so no journey spells it. The keypad's
/// words and line bound are core/replay/account/keypad.go's: a journey cannot import Go, so these copy them.
struct Keypad {
    /// A keypad answer is a number or a word, far shorter than this: keypad.go's maxLine.
    private static let maxAnswer = 64

    private let port: Int

    init() throws {
        guard let port = ProcessInfo.processInfo.environment["JOURNEY_KEYPAD_PORT"].flatMap(Int.init) else {
            throw KeypadError("the journey task gives no JOURNEY_KEYPAD_PORT")
        }
        self.port = port
    }

    /// The account's number, as a person types it into the link screen.
    func askNumber() throws -> String { try ask("number") }

    /// Types code on the phone: true when the phone took it.
    func enterCode(_ code: String) throws -> Bool { try ask("code " + code) == "ok" }

    private func ask(_ line: String) throws -> String {
        var input: InputStream?
        var output: OutputStream?
        Stream.getStreamsToHost(withName: "127.0.0.1", port: port, inputStream: &input, outputStream: &output)
        guard let input, let output else { throw KeypadError("the keypad has no streams") }
        input.open()
        output.open()
        defer {
            input.close()
            output.close()
        }
        let sent = Array((line + "\n").utf8)
        var written = 0
        while written < sent.count {
            let count = sent[written...].withUnsafeBufferPointer { output.write($0.baseAddress!, maxLength: $0.count) }
            guard count > 0 else {
                throw KeypadError("the keypad took no line: \(String(describing: output.streamError))")
            }
            written += count
        }
        var answer: [UInt8] = []
        var buffer = [UInt8](repeating: 0, count: Self.maxAnswer)
        while !answer.contains(UInt8(ascii: "\n")) && answer.count < Self.maxAnswer {
            let count = input.read(&buffer, maxLength: buffer.count)
            guard count > 0 else {
                throw KeypadError("the keypad gave no answer: \(String(describing: input.streamError))")
            }
            answer += buffer[..<count]
        }
        return String(decoding: answer.prefix { $0 != UInt8(ascii: "\n") }, as: UTF8.self)
    }
}

/// KeypadError is why the keypad could not be asked.
struct KeypadError: Error, CustomStringConvertible {
    let description: String

    init(_ description: String) {
        self.description = description
    }
}
