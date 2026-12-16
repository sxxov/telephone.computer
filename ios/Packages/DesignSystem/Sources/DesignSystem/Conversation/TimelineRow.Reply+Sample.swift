import CoreClient

extension TimelineRow.Reply {
    /// Ready options with these words, each from two memories of one Space, as a board's samples draw them.
    static func makeSample(_ words: [String]) -> TimelineRow.Reply {
        .ready(.init(options: words.map { ReplyOption(text: $0, memoryCount: 2, spaceName: "Family") }))
    }
}
