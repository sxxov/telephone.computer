import CoreGraphics

/// Where a screenful sits in its page: the first, the last, both (a page that fits) or one between.
nonisolated struct Screenful {
    let isFirst: Bool
    let isLast: Bool
}

/// A partial view above the room's top (under the navigation bar's blur, or under the status bar on a page with none),
/// below its bottom (under a screen's bottom bar, or past a board's clipped page) or at the screen edge can give a
/// contrast result that depends on where the page stopped. A cut element gets its turn when the next screenful shows
/// it whole, unless it is taller than the room. The audit fails if the overlap cannot guarantee that turn. What sits
/// wholly above the room counts on the first screenful, as the navigation bar's own controls do; what sits wholly
/// below it, on the screen, counts on the last, as a bottom bar's own controls do, once no page text scrolls under
/// them.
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
    private let bottom: CGFloat
    private let overlap: CGFloat

    init(screen: CGRect, top: CGFloat, bottom: CGFloat, overlap: CGFloat) {
        self.screen = screen
        self.top = top
        self.bottom = bottom
        self.overlap = overlap
    }

    /// Counts finding, whose element is at frame on the screen (none if it names no element), on screenful.
    func add(
        _ finding: AuditFinding, at frame: CGRect?, on screenful: Screenful,
        identity: @autoclosure () throws -> String?
    ) rethrows {
        guard let frame else {
            if unplaced.insert(finding).inserted {
                found.append(finding)
            }
            return
        }
        if frame.maxY <= top {
            guard screenful.isFirst else { return }
        } else if frame.minY >= bottom, frame.maxY <= screen.maxY {
            guard screenful.isLast else { return }
        } else if frame.minY < top || frame.maxY > bottom, frame.height < bottom - top {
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
