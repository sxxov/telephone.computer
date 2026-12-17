import CoreClient

extension TimelineRow.Suggestions {
    /// Ready options with these words, as `ReplyOption.makeSample` makes each.
    public nonisolated static func makeSample(_ words: [String]) -> TimelineRow.Suggestions {
        .ready(.init(options: words.map { ReplyOption.makeSample($0) }))
    }
}

extension ReplyOption {
    /// An option with these words, from two memories of one Space, as the boards, the feature screens' previews and
    /// their models' tests draw one: the core counts an option's memories and names its Space, so a sample's are fixed.
    public nonisolated static func makeSample(_ text: String) -> ReplyOption {
        ReplyOption(text: text, memoryCount: 2, spaceName: "Family")
    }
}
