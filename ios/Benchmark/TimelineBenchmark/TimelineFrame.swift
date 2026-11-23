import QuartzCore

/// TimelineFrame is one display frame of a timeline list, as the harness reads it, in the content's coordinates: each
/// visible row's top and bottom, and the viewport's top and bottom, the bottom being above the composer and the
/// keyboard. Each comes twice: where the list stands, its glides and animations done, and where it is drawn.
struct TimelineFrame {
    /// A row's top and bottom, where the list stands and as drawn.
    struct Place {
        let standing: ClosedRange<CGFloat>
        let drawn: ClosedRange<CGFloat>
    }

    var time: CFTimeInterval
    /// The rows drawn in the drawn viewport.
    var rows: [AnyHashable: Place]
    var viewport: ClosedRange<CGFloat>
    var drawnViewport: ClosedRange<CGFloat>
    /// The content moves under a finger: a drag, or the deceleration after it.
    var scrolling: Bool
    /// How far all the list's glides have had to travel, summed, since it opened: the jump in what its glides have
    /// still to travel at each update the harness applies. What an update adds is how far that update's rows rise on a
    /// glide rather than at once.
    var glided: CGFloat
    /// How much of the drawn viewport that rows should fill no row is drawn in.
    var blank: CGFloat
    /// The newest row's bottom is at the viewport's bottom, where the list stands.
    var atBottom: Bool
    /// The height of all the rows, as the list has laid them out so far.
    var content: CGFloat
    /// How many updates the harness had applied when it read the frame, so a frame in which one lands is told from one
    /// in which none did. The meter sets it.
    var updates = 0

    /// How far the drawn viewport stands from where the list stands, while it glides: zero at rest.
    var trailing: CGFloat { drawnViewport.lowerBound - viewport.lowerBound }

    /// How far a row's bottom is drawn above the drawn viewport's bottom, or nil when it is not visible.
    func measureRise(of key: AnyHashable) -> CGFloat? {
        rows[key].map { drawnViewport.upperBound - $0.drawn.upperBound }
    }

    /// How far a row's bottom sits above the viewport's bottom where the list stands, its animations done.
    func measureStandingRise(of key: AnyHashable) -> CGFloat? {
        rows[key].map { viewport.upperBound - $0.standing.upperBound }
    }
}

/// FrameReader reads a list's frames for the sampler.
protocol FrameReader: AnyObject {
    /// The list's frame, read once the changes of the display frame that started at `time` have committed.
    func readFrame(at time: CFTimeInterval) -> TimelineFrame?
}
