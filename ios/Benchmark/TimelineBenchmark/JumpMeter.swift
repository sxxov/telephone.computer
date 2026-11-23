import CoreClient
import DesignSystem
import Foundation
import Observation

/// JumpMeter judges, from the frames the harness reads of a list, whether a visible row moved when it should not have
/// (RFC 6.4, G3). Each update or viewport change opens a window, until the next one:
/// - hold: a change that lands off the bottom, or anywhere while the user reads history, keeps the lowest visible row
///   it leaves alone where it was above the viewport's bottom, but for the glides the change starts. Its largest
///   drift over the window is the jump;
/// - follow: a change that appends while the list is at the bottom ends with the list at the bottom;
/// - inset: the keyboard or the reply sheet keeps the lowest visible row where it was above the viewport's bottom.
///
/// The list's glide to the bottom is the one motion it makes by itself, so the meter judges two frames apart:
/// - while the user scrolls, as drawn: every visible row moves by the same amount (tear), and no one frame steps far
///   out of the motion around it (spike);
/// - otherwise where the list stands, its glides set aside: a visible row the update leaves alone moves only by as
///   far as the glides the update starts, which carry it there on their spring. When no update lands between the
///   frames, no visible row moves at all (late); when one lands, a row that moves otherwise moved without animation
///   (landed).
///
/// A window in which the user scrolls is skipped. An update that touches a row on screen (in view) moves its neighbours
/// as the list animates it: its drift is reported apart, as "<kind>-in-view", and its landing is not judged. Where rows
/// should be drawn and none is (blank) is counted apart. Every jump it finds it records as an incident: what moved,
/// how far, and what came before.
@Observable
final class JumpMeter {
    private(set) var summary = "measuring"
    private(set) var incidents: [String] = []
    /// No finger moves the list: no drag, and no deceleration after one. It changes only when that does.
    private(set) var resting = true

    @ObservationIgnored private var last: TimelineFrame?
    /// How many updates the harness has applied.
    @ObservationIgnored private var applied = 0
    @ObservationIgnored private var window: Window?
    @ObservationIgnored private var steps: [CGFloat] = []
    /// How far the rows moved as drawn between the last two frames, while the user scrolls.
    @ObservationIgnored private var pace: CGFloat = 0
    @ObservationIgnored private var tally = Tally()
    /// The last frame in which the user scrolled, and the first frame of the user's scroll under way.
    @ObservationIgnored private var scrolled: CFTimeInterval = 0
    @ObservationIgnored private var scrollBegan: CFTimeInterval = 0
    /// The last window closed, for an incident after it.
    @ObservationIgnored private var closed: Window?

    /// Opens the window of an update, before the model applies it to rows.
    func openWindow(applying update: Observed<TimelineRow>, to rows: [TimelineRow]) {
        applied += 1
        guard case .changes(let changed, let changes) = update, let keys = update.keys else { return }
        let kind = Self.classifyKind(of: changes, rows: changed, before: rows)
        let touched = Set(keys.touched.map(AnyHashable.init))
        open(kind: kind, touched: touched, follows: kind == "append" && last?.atBottom == true)
    }

    /// Opens the window of a change of the viewport's height.
    func openInsetWindow(_ kind: String) {
        open(kind: kind, touched: [], follows: false)
    }

    func judge(_ read: TimelineFrame) {
        var frame = read
        frame.updates = applied
        defer { last = frame }
        tally.frames += 1
        if frame.blank > max(0.5, tally.blank.largest) { note("blank \(Self.formatPoints(frame.blank)) pt", in: frame) }
        tally.blank.note(frame.blank)
        if !frame.atBottom { tally.history += 1 }
        track(scrollIn: frame)
        if var open = window, !open.inView, open.touched.contains(where: { frame.rows[$0] != nil }) {
            open.inView = true
            window = open
        }
        if let last { judgeMotion(last, frame) }
        guard var open = window else { return }
        if frame.scrolling { open.disturbed = true }
        if let anchor = open.anchor {
            if let rise = frame.measureStandingRise(of: anchor) {
                open.drift = max(open.drift, abs(rise - open.rise + frame.glided - open.start.glided))
            } else {
                open.lost = true
            }
        }
        open.endedAtBottom = frame.atBottom
        open.end = frame
        window = open
    }

    /// Notes the user's scrolls: when each began, how far above the bottom it left the list, and its last frame.
    private func track(scrollIn frame: TimelineFrame) {
        if frame.scrolling, last?.scrolling != true { scrollBegan = frame.time }
        if let last, last.scrolling, !frame.scrolling {
            let elapsed = Int(((frame.time - scrollBegan) * 1000).rounded())
            tally.scrolls.append("\(Int((frame.content - frame.viewport.upperBound).rounded())) pt in \(elapsed) ms")
        }
        if frame.scrolling { scrolled = frame.time }
        if resting == frame.scrolling { resting = !frame.scrolling }
    }

    /// Judges the motion of the rows the open window leaves alone, from one frame to the next.
    private func judgeMotion(_ before: TimelineFrame, _ after: TimelineFrame) {
        let touched = window?.touched ?? []
        let glide = after.glided - before.glided
        var drawn: [CGFloat] = []
        var standing: [CGFloat] = []
        for key in after.rows.keys where !touched.contains(key) {
            if let now = after.measureRise(of: key), let then = before.measureRise(of: key) {
                drawn.append(now - then)
            }
            if let now = after.measureStandingRise(of: key), let then = before.measureStandingRise(of: key) {
                standing.append(now - then + glide)
            }
        }
        guard let lowest = drawn.min(), let highest = drawn.max() else { return }
        pace = drawn.sorted()[drawn.count / 2]
        if before.scrolling || after.scrolling {
            scroll(tear: highest - lowest)
            return
        }
        steps = []
        let moved = standing.map(abs).max() ?? 0
        if after.updates == before.updates {
            tally.late.note(moved)
            if moved > 0.5 { note("late", moved: moved, before, after) }
        } else if window?.inView != true {
            tally.landed.note(moved)
            if moved > 0.5 { note("landed", moved: moved, before, after) }
        }
    }

    /// Judges a frame of the user's scroll: how far apart the visible rows moved (tear), and whether the step before
    /// this one stood far out of the two around it, which agree (spike).
    private func scroll(tear: CGFloat) {
        tally.tears.note(tear)
        steps.append(pace)
        if steps.count > 3 { steps.removeFirst() }
        if steps.count == 3, Self.isSpike(steps) { tally.spikes += 1 }
    }

    private static func isSpike(_ steps: [CGFloat]) -> Bool {
        abs(steps[1] - steps[0]) > 24 && abs(steps[1] - steps[2]) > 24 && abs(steps[0] - steps[2]) < 12
    }

    private func note(_ what: String, moved: CGFloat, _ before: TimelineFrame, _ after: TimelineFrame) {
        let window = window.map { " (follows \($0.follows))" } ?? ""
        let top = after.viewport.lowerBound - before.viewport.lowerBound
        note(
            "\(what) \(Self.formatPoints(moved)) pt, top \(Self.formatPoints(top))"
                + " bottom \(Self.formatPoints(after.viewport.upperBound - before.viewport.upperBound))"
                + " content \(Self.formatPoints(after.content - before.content))"
                + " trailing \(Self.formatPoints(before.trailing))>\(Self.formatPoints(after.trailing))"
                + " glided \(Self.formatPoints(after.glided - before.glided))"
                + " atBottom \(before.atBottom)>\(after.atBottom)\(window)"
                + Self.describeResized(before, after),
            at: after.time)
    }

    /// The visible rows whose height changed between two frames: how much, and how far above the bottom each stands.
    private static func describeResized(_ before: TimelineFrame, _ after: TimelineFrame) -> String {
        let changes = after.rows.compactMap { key, place -> String? in
            guard let old = before.rows[key] else { return nil }
            let grown =
                (place.standing.upperBound - place.standing.lowerBound)
                - (old.standing.upperBound - old.standing.lowerBound)
            guard abs(grown) > 0.5 else { return nil }
            return "\(formatPoints(grown))@\(formatPoints(after.measureStandingRise(of: key) ?? 0))"
        }
        let new = after.rows.keys.filter { before.rows[$0] == nil }.count
        return " resized [\(changes.joined(separator: " "))] new \(new)"
    }

    /// Records where no row was drawn: how far the drawn rows stand inside the drawn viewport, and its glide.
    private func note(_ blank: String, in frame: TimelineFrame) {
        let below = (frame.rows.values.map(\.drawn.lowerBound).min() ?? 0) - frame.drawnViewport.lowerBound
        let above = frame.drawnViewport.upperBound - (frame.rows.values.map(\.drawn.upperBound).max() ?? 0)
        note(
            "\(blank), rows \(Self.formatPoints(below)) pt below the top,"
                + " \(Self.formatPoints(above)) pt above the bottom, trailing \(Self.formatPoints(frame.trailing))",
            at: frame.time)
    }

    /// Records an incident with what came before it: the window open or last closed, and the last scroll.
    private func note(_ incident: String, at time: CFTimeInterval) {
        guard incidents.count < 16 else { return }
        let since = { (moment: CFTimeInterval) in "\(Int(((time - moment) * 1000).rounded())) ms" }
        let context =
            if let window { "in \(window.kind) +\(since(window.opened))" } else if let closed {
                "after \(closed.kind) +\(since(closed.opened))"
            } else { "before any update" }
        incidents.append("\(incident), \(context), scrolled \(scrolled > 0 ? since(scrolled) : "never") ago")
    }

    private static func formatPoints(_ value: CGFloat) -> String { String(format: "%.1f", value) }

    private func open(kind: String, touched: Set<AnyHashable>, follows: Bool) {
        close()
        guard let last else { return }
        let anchor = last.rows.filter { !touched.contains($0.key) }.max {
            $0.value.standing.upperBound < $1.value.standing.upperBound
        }
        window = Window(
            kind: kind, opened: last.time, start: last, end: last, follows: follows, touched: touched,
            anchor: anchor?.key, rise: anchor.flatMap { last.measureStandingRise(of: $0.key) } ?? 0,
            inView: touched.contains { last.rows[$0] != nil }, disturbed: last.scrolling, endedAtBottom: last.atBottom)
    }

    private func close() {
        defer { window = nil }
        guard let window, let last else { return }
        closed = window
        if tally.record(window) {
            let what =
                window.follows
                ? "follow missed the bottom"
                : window.lost ? "lost its row" : "moved \(Self.formatPoints(window.drift)) pt"
            let (start, end) = (window.start, window.end)
            note(
                "\(window.kind) \(what), top \(Self.formatPoints(end.viewport.lowerBound - start.viewport.lowerBound))"
                    + " bottom \(Self.formatPoints(end.viewport.upperBound - start.viewport.upperBound))"
                    + " content \(Self.formatPoints(end.content - start.content))",
                at: last.time)
        }
        summary = tally.description
    }

    /// The kind of an update, as the stream's events make them.
    static func classifyKind(of changes: [RowChange], rows: [TimelineRow], before: [TimelineRow]) -> String {
        switch changes.first {
        case .insert(let insert) where insert.afterKey.isEmpty && !before.isEmpty: "prepend"
        case .insert(let insert) where insert.afterKey == before.last?.key: "append"
        case .insert: "gap"
        case .remove: "delete"
        case .move: "move"
        case .update:
            rows.allSatisfy { row in before.first { $0.key == row.key }?.text == row.text } ? "ticks" : "edit"
        case nil: "none"
        }
    }
}

/// Window is one update's or viewport change's measurement, until the next.
struct Window {
    let kind: String
    /// The time of the last frame before the update or viewport change.
    let opened: CFTimeInterval
    /// The last frame before the window, and the last in it.
    let start: TimelineFrame
    var end: TimelineFrame
    let follows: Bool
    let touched: Set<AnyHashable>
    let anchor: AnyHashable?
    /// The anchor's standing rise before the window.
    let rise: CGFloat
    var drift: CGFloat = 0
    var lost = false
    var inView: Bool
    var disturbed: Bool
    var endedAtBottom: Bool
}

/// Tally counts what the meter judged, for the summary the UI test reads.
struct Tally: CustomStringConvertible {
    /// A count of cases, how many moved more than half a point, and the largest move.
    struct Count {
        var cases = 0
        var moved = 0
        var largest: CGFloat = 0

        mutating func note(_ move: CGFloat) {
            cases += 1
            if move > 0.5 {
                moved += 1
                largest = max(largest, move)
            }
        }
    }

    var frames = 0
    var kinds: [String: Count] = [:]
    var follow = Count()
    var skipped = 0
    var late = Count()
    var landed = Count()
    var tears = Count()
    /// How much of the drawn viewport no row was drawn in, frame by frame.
    var blank = Count()
    var spikes = 0
    /// The frames in which the list stood above the bottom, and where each of the user's scrolls left it: how far above
    /// the bottom, and how long the scroll lasted.
    var history = 0
    var scrolls: [String] = []

    /// Counts a window, and answers whether it was a jump: a hold that moved, or a follow that missed. A window that
    /// touched a row on screen is no jump, since the list animates it.
    mutating func record(_ window: Window) -> Bool {
        if window.disturbed {
            skipped += 1
            return false
        }
        if window.follows {
            follow.note(window.endedAtBottom ? 0 : 1)
            return !window.endedAtBottom
        }
        let kind = window.inView ? window.kind + "-in-view" : window.kind
        let drift = window.lost ? .infinity : window.drift
        kinds[kind, default: Count()].note(drift)
        return !window.inView && drift > 0.5
    }

    /// Holds that moved, follows that missed, and rows that moved late or stepped as an update landed: what the list
    /// must never do.
    var jumps: Int {
        kinds.filter { !$0.key.hasSuffix("-in-view") }.values.map(\.moved).reduce(0, +) + follow.moved + late.moved
            + landed.moved
    }

    var description: String {
        func show(_ name: String, _ count: Count) -> String {
            "\(name) \(count.moved)/\(count.cases) max \(String(format: "%.1f", count.largest))"
        }
        let kinds = kinds.keys.sorted().map { show($0, self.kinds[$0] ?? Count()) }
        let rest = [
            show("follow-missed", follow), show("late", late), show("landed", landed), show("tear", tears),
            "spikes \(spikes)", "skipped \(skipped)", show("blank", blank), "frames \(frames)",
            "history \(history) frames", "scrolls [\(scrolls.joined(separator: ", "))]",
        ]
        return (["jumps \(jumps)"] + kinds + rest).joined(separator: "; ")
    }
}
