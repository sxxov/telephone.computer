import CoreGraphics

/// A partial view above the room's top (under the navigation bar's blur, or under the status bar on a page with none)
/// or at the screen edge can give a contrast result that depends on where the page stopped. A cut element gets its turn
/// when the next screenful shows it whole, unless it is taller than the viewport. The audit fails if the overlap cannot
/// guarantee that turn.
@MainActor final class Tally {
    private struct CountedElement: Hashable {
        let rule: String
        let identity: String
    }

    private(set) var found: [AuditFinding] = []
    /// The heights of cut elements too tall to be sure a screenful shows them whole.
    var uncounted: [CGFloat] = []
    private var unplaced: Set<AuditFinding> = []
    private var counted: Set<CountedElement> = []
    private let screen: CGRect
    private let top: CGFloat
    private let overlap: CGFloat

    init(screen: CGRect, top: CGFloat, overlap: CGFloat) {
        self.screen = screen
        self.top = top
        self.overlap = overlap
    }

    /// Counts finding, whose element is at frame on the screen (none if it names no element), on the page's first
    /// screenful or a later one.
    func add(
        _ finding: AuditFinding, at frame: CGRect?, first: Bool, identity: @autoclosure () throws -> String?
    ) rethrows {
        guard let frame else {
            if unplaced.insert(finding).inserted {
                found.append(finding)
            }
            return
        }
        if frame.maxY <= top {
            guard first else { return }
        } else if frame.minY < top || frame.maxY > screen.maxY, frame.height < screen.maxY - top {
            if frame.height > overlap {
                uncounted.append(frame.height)
            }
            return
        }
        // An inline symbol can change its label as the text size passes reflow the page.
        if let identity = try identity(), !counted.insert(.init(rule: finding.rule, identity: identity)).inserted {
            return
        }
        found.append(finding)
    }
}
