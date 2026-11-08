import CoreClient
import DesignSystem
import Foundation
import Observation

/// JumpMeter judges, from a probe's frames, whether a visible row moved when it should not have (RFC 6.4, G3). Each
/// update or viewport change opens a window, until the next one:
/// - hold: a change that lands off the bottom, or anywhere while the user reads history, keeps the lowest visible row
///   it leaves alone where it was above the viewport's bottom. Its largest drift over the window is the jump;
/// - follow: a change that appends while the list is at the bottom ends with the list at the bottom;
/// - inset: the keyboard or the reply sheet keeps the lowest visible row where it was above the viewport's bottom.
///
/// Between updates, at rest, no visible row moves at all (late: a row laid out a frame late). While scrolling, every
/// visible row moves by the same amount (tear), and no one frame steps far out of the motion around it (spike).
/// A window in which the user scrolls is skipped.
@Observable
final class JumpMeter {
    private(set) var summary = "measuring"

    @ObservationIgnored private var last: TimelineProbe.Frame?
    @ObservationIgnored private var window: Window?
    @ObservationIgnored private var fresh = false
    @ObservationIgnored private var steps: [CGFloat] = []
    @ObservationIgnored private var tally = Tally()

    /// Opens the window of an update, before the model applies it to rows.
    func willApply(_ update: Observed<TimelineRow>, to rows: [TimelineRow]) {
        guard case .changes(let changed, let changes) = update else { return }
        let kind = Self.kind(of: changes, rows: changed, before: rows)
        var touched = Set<AnyHashable>()
        for change in changes {
            switch change {
            case .insert(let insert): touched.insert(changed[Int(insert.row)].key)
            case .update(let update): touched.insert(changed[Int(update.row)].key)
            case .remove(let remove): touched.insert(remove.key)
            case .move(let move): touched.insert(move.key)
            }
        }
        open(kind: kind, touched: touched, follows: kind == "append" && last?.atBottom == true)
    }

    /// Opens the window of a change of the viewport's height.
    func willChangeInset(_ kind: String) {
        open(kind: kind, touched: [], follows: false)
    }

    func frame(_ frame: TimelineProbe.Frame) {
        defer {
            last = frame
            fresh = false
        }
        tally.frames += 1
        if let last, !fresh {
            between(last, frame)
        }
        guard var open = window else { return }
        if frame.scrolling && !open.follows { open.disturbed = true }
        if !open.inView && open.touched.contains(where: { frame.rows[$0] != nil }) { open.inView = true }
        if let anchor = open.anchor {
            if let rise = frame.rise(of: anchor) {
                open.drift = max(open.drift, abs(rise - open.rise))
            } else {
                open.lost = true
            }
        }
        open.endedAtBottom = frame.atBottom
        window = open
    }

    /// Judges the motion between two frames with no update between them.
    private func between(_ before: TimelineProbe.Frame, _ after: TimelineProbe.Frame) {
        var moves: [CGFloat] = []
        for key in after.rows.keys {
            if let now = after.rise(of: key), let then = before.rise(of: key) {
                moves.append(now - then)
            }
        }
        guard let lowest = moves.min(), let highest = moves.max() else { return }
        if before.scrolling || after.scrolling {
            tally.tears.note(highest - lowest)
            steps.append(moves.sorted()[moves.count / 2])
            if steps.count > 3 { steps.removeFirst() }
            if steps.count == 3, abs(steps[1] - steps[0]) > 24, abs(steps[1] - steps[2]) > 24,
                abs(steps[0] - steps[2]) < 12
            {
                tally.spikes += 1
            }
        } else {
            steps = []
            tally.late.note(max(abs(lowest), abs(highest)))
        }
    }

    private func open(kind: String, touched: Set<AnyHashable>, follows: Bool) {
        close()
        fresh = true
        guard let last else { return }
        let anchor = last.rows.filter { !touched.contains($0.key) }.max { $0.value.upperBound < $1.value.upperBound }
        window = Window(
            kind: kind, follows: follows, touched: touched, anchor: anchor?.key,
            rise: anchor.flatMap { last.rise(of: $0.key) } ?? 0, inView: touched.contains { last.rows[$0] != nil },
            disturbed: last.scrolling, endedAtBottom: last.atBottom)
    }

    private func close() {
        defer { window = nil }
        guard let window else { return }
        tally.record(window)
        summary = tally.description
    }

    /// The kind of an update, as the stream's events make them.
    static func kind(of changes: [RowChange], rows: [TimelineRow], before: [TimelineRow]) -> String {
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

/// Window is one update's or viewport change's measurement, until the next. An update that touches a row on screen
/// (in view) moves its neighbours as the list animates it: its drift is reported apart, as "<kind>-in-view", and is no
/// jump unless it was drawn without animation, which the meter cannot see.
struct Window {
    let kind: String
    let follows: Bool
    let touched: Set<AnyHashable>
    let anchor: AnyHashable?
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
    var tears = Count()
    var spikes = 0

    mutating func record(_ window: Window) {
        if window.disturbed {
            skipped += 1
        } else if window.follows {
            follow.note(window.endedAtBottom ? 0 : 1)
        } else {
            let kind = window.inView ? window.kind + "-in-view" : window.kind
            kinds[kind, default: Count()].note(window.lost ? .infinity : window.drift)
        }
    }

    var description: String {
        func show(_ name: String, _ count: Count) -> String {
            "\(name) \(count.moved)/\(count.cases) max \(String(format: "%.1f", count.largest))"
        }
        let kinds = kinds.keys.sorted().map { show($0, self.kinds[$0] ?? Count()) }
        let rest = [
            show("follow-missed", follow), show("late", late), show("tear", tears), "spikes \(spikes)",
            "skipped \(skipped)", "frames \(frames)",
        ]
        return (kinds + rest).joined(separator: "; ")
    }
}
