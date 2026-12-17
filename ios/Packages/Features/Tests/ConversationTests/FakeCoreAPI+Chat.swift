import CoreClient
import DesignSystem

extension FakeCoreAPI {
    /// A core whose chat has these capabilities and whose timeline holds this one row, each stream ending after a
    /// snapshot.
    nonisolated static func makeChat(
        capabilities: ChatCapabilities = ChatCapabilities(send: true),
        row: TimelineRow = .makeSample("Are you still coming tonight?")
    ) -> FakeCoreAPI {
        var core = FakeCoreAPI()
        core.onObserveChat = { request in
            .makeSnapshot(
                ChatRow(
                    key: request.chatKey, title: "Aisyah", kind: .direct, capabilities: capabilities, initials: "A",
                    history: ChatHistory(sync: .default)))
        }
        core.onObserveTimeline = { _ in .makeSnapshot(row) }
        return core
    }
}

extension AsyncThrowingStream where Failure == any Error {
    /// A stream that gives one snapshot of this row, then ends.
    nonisolated static func makeSnapshot<Row>(_ row: Row) -> Self where Element == Observed<Row> {
        AsyncThrowingStream { stream in
            stream.yield(.snapshot([row]))
            stream.finish()
        }
    }
}
