import QuartzCore

extension CAFrameRateRange {
    /// Every display link that moves the conversation or watches it move runs at the display's full rate, with a floor
    /// so a glide steps no further per frame than a fling does.
    public static var motion: CAFrameRateRange {
        CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
    }
}
