import QuartzCore

extension CAFrameRateRange {
    /// The rate of every display link that moves the conversation or watches it move: the display's full 120 Hz on
    /// ProMotion, and never under 60, so a glide steps no further per frame than a fling does.
    public static var motion: CAFrameRateRange {
        CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
    }
}
