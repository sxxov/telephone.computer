import CoreClient
import Foundation

/// StreamTransport answers ObserveTimeline with the fake stream tools/cmd/timeline writes (mise run
/// build:fake-timeline), bundled as timeline.pb: its length-delimited ObserveTimelineResponse messages, which the
/// generated client splits (delimited) and decodes as it does the core's. The snapshot comes at once. The rest come one
/// per interval while the gate is open (live), or all at once, after which the stream ends (preload).
nonisolated struct StreamTransport: CoreTransport {
    let frames: [Data]
    let interval: Duration?
    let gate: StreamGate

    init(file: URL, interval: Duration?, gate: StreamGate) throws {
        frames = try delimited(Data(contentsOf: file))
        self.interval = interval
        self.gate = gate
    }

    func submit(_ method: String, _ request: Data) -> CoreAnswer<Data> {
        CoreAnswer(.failure(CoreAPIError.unimplemented(method)))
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
