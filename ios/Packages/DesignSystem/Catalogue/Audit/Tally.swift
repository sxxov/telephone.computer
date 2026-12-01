import CoreGraphics

/// A partial view under the navigation bar's blur or at the screen edge can give a contrast result that depends on
/// where the page stopped. A cut element gets its turn when the next screenful shows it whole, unless it is taller
/// than the viewport. The audit fails if the overlap cannot guarantee that turn.
@MainActor final class Tally {
    private struct Sighting: Hashable {
        let rule: String
        let identity: String
    }

    private(set) var found: [AuditFinding] = []
    var sightings: [AuditSighting] = []
    /// The heights of cut elements too tall to be sure a screenful shows them whole.
    var uncounted: [CGFloat] = []
    private var unplaced: Set<AuditFinding> = []
    private var placed: Set<Sighting> = []
    private let screen: CGRect
    private let bar: CGFloat
    private let overlap: CGFloat

    /// screen is the app's frame, bar the bottom of its navigation bar (the screen's top if it has none), and drag
    /// how far each drag moves the page.
    init(screen: CGRect, bar: CGFloat, drag: CGFloat) {
        self.screen = screen
        self.bar = bar
        overlap = screen.maxY - bar - drag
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
        if frame.maxY <= bar {
            guard first else { return }
        } else if frame.minY < bar || frame.maxY > screen.maxY, frame.height < screen.maxY - bar {
            if frame.height > overlap {
                uncounted.append(frame.height)
            }
            return
        }
        // An inline symbol can change its label as the text size passes reflow the page.
        if let identity = try identity(), !placed.insert(Sighting(rule: finding.rule, identity: identity)).inserted {
            return
        }
        found.append(finding)
    }
}
