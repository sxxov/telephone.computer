/// How large the previews a prepared file carries are: the thumbnail a video or photo shows before it loads, and the
/// bars a voice note draws. Like `Accepts`, the caller states it, so no size is decided here.
public struct Previews: Hashable, Sendable {
    /// The longer side of a thumbnail, in pixels.
    public var thumbnailSide: Int
    /// How many bars a recording's waveform has.
    public var waveformBars: Int

    public init(thumbnailSide: Int, waveformBars: Int) {
        self.thumbnailSide = thumbnailSide
        self.waveformBars = waveformBars
    }
}
