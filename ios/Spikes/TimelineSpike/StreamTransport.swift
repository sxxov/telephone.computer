import CoreClient
import Foundation

/// StreamTransport answers ObserveTimeline with the fake stream tools/faketimeline writes (mise run
/// build:fake-timeline), bundled as timeline.pb: its length-delimited ObserveTimelineResponse messages, which the
/// generated client decodes as it decodes the core's. The snapshot comes at once. The rest come one per interval while
/// the gate is open (live), or all at once, after which the stream ends (preload).
nonisolated struct StreamTransport: CoreTransport {
    let frames: [Data]
    let interval: Duration?
    let gate: StreamGate

    init(file: URL, interval: Duration?, gate: StreamGate) throws {
        frames = Self.split(try Data(contentsOf: file))
        self.interval = interval
        self.gate = gate
    }

    /// The messages of a length-delimited file: each a varint length, then that many bytes.
    static func split(_ data: Data) -> [Data] {
        var frames: [Data] = []
        var index = data.startIndex
        while index < data.endIndex {
            var length = 0
            var shift = 0
            while true {
                let byte = data[index]
                index += 1
                length |= Int(byte & 0x7f) << shift
                if byte < 0x80 { break }
                shift += 7
            }
            frames.append(data[index..<index + length])
            index += length
        }
        return frames
    }

    func call(_ method: String, _ request: Data) async throws -> Data {
        throw CoreAPIError.unimplemented(method)
    }

    func subscribe(_ method: String, _ request: Data) -> AsyncThrowingStream<Data, any Error> {
        let frames = frames
        let interval = interval
        let gate = gate
        return AsyncThrowingStream { continuation in
            let task = Task {
                for (index, frame) in frames.enumerated() {
                    if index > 0, let interval {
                        try await Task.sleep(for: interval)
                        while let wait = await gate.wait() {
                            try await Task.sleep(for: wait)
                        }
                    }
                    continuation.yield(frame)
                }
                if interval == nil { continuation.finish() }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}

/// StreamGate holds a live stream back for a while, so a change of the viewport (the keyboard, the reply sheet) is
/// measured alone.
@MainActor
final class StreamGate {
    private var until = ContinuousClock.now

    func hold(for duration: Duration) {
        until = .now + duration
    }

    /// How long the stream still waits, or nil when it may go on.
    func wait() -> Duration? {
        let left = until - .now
        return left > .zero ? left : nil
    }
}
