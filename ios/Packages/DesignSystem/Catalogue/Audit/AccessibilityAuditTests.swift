import DesignSystem
import Foundation
import UIKit
import XCTest

/// Each board's page and each feature screen's preview, audited for accessibility (RFC 9.3) by every audit type
/// Xcode has, in each variant its snapshots draw in. The catalogue app is launched once a page and variant, on the
/// page alone, by its name, at the variant's appearance and text size; the audit runs on each screenful, scrolling
/// down until the page ends. With AUDIT_FINDINGS naming a folder (TEST_RUNNER_AUDIT_FINDINGS through xcodebuild, as
/// test:ios-l3 sets it), each page and variant's findings are written there, and tools/cmd/accessibility holds them to
/// tools/baselines/iosaudit.txt; without it, each finding fails the test. The class is nonisolated, as XCTestCase is,
/// and its tests drive the app from the main actor.
nonisolated class AccessibilityAuditTests: XCTestCase {
    /// Each audit type iOS has, by the rule name the baseline gives it. The audit runs all of them, `.all`; a finding
    /// of a type this leaves out counts as "unknown", which the baseline holds none of, so it fails.
    static let rules: [(type: XCUIAccessibilityAuditType, name: String)] = [
        (.contrast, "contrast"), (.dynamicType, "dynamicType"), (.elementDetection, "elementDetection"),
        (.hitRegion, "hitRegion"), (.sufficientElementDescription, "sufficientElementDescription"),
        (.textClipped, "textClipped"), (.trait, "trait"),
    ]

    /// The audit's passes on each screenful: first the types that look at the page as it is, then each that tries
    /// other text sizes (clipped text, then Dynamic Type), which lays the page out again and leaves it moved, so the
    /// first pass sees the screenful the drag left; one pass a type keeps each within the audit's time.
    static let passes: [XCUIAccessibilityAuditType] = {
        let asItIs: XCUIAccessibilityAuditType = [
            .contrast, .elementDetection, .hitRegion, .sufficientElementDescription, .trait,
        ]
        return [asItIs, .textClipped, XCUIAccessibilityAuditType.all.subtracting(asItIs).subtracting(.textClipped)]
    }()

    /// How many screenfuls a page may take: one still scrolling after them fails.
    private static let screenfuls = 40

    /// Every page the catalogue holds, by the name the app opens it by, or those AUDIT_PAGES names, comma-separated, to
    /// audit a few again; tools/cmd/accessibility fails a run that left a page out.
    @MainActor static var pages: [String] {
        let all = Catalogue.boards.map(\.name) + CatalogueScreen.all.map(\.id)
        guard let some = ProcessInfo.processInfo.environment["AUDIT_PAGES"] else {
            return all
        }
        return all.filter(some.split(separator: ",").map(String.init).contains)
    }

    /// How many shards the audit is split into: one class each (AuditShard0 on), which xcodebuild's parallel testing
    /// hands to Simulator clones as each comes free, as test:ios-l3 runs it; four times its workers, so no clone is
    /// left with the slowest pages while the others wait.
    static let shards = 12

    /// Audits shard's share of every page in every variant: every shards-th of them, from the shard-th.
    @MainActor func audit(shard: Int) {
        continueAfterFailure = true
        // Variant by variant, so each shard has its share of the largest text, which takes the longest.
        let all = Variant.all.flatMap { variant in Self.pages.map { ($0, variant) } }
        for (page, variant) in all.enumerated().filter({ $0.offset % Self.shards == shard }).map(\.element) {
            XCTContext.runActivity(named: "\(page) in \(variant.name)") { _ in
                let start = Date.now
                do {
                    let (found, screenfuls) = try audit(page, in: variant)
                    try report(found, of: page, in: variant, screenfuls: screenfuls, since: start)
                } catch {
                    // No report, so tools/cmd/accessibility fails the run too; the next page still runs.
                    XCTFail("\(page) in \(variant.name): the audit did not finish: \(error.localizedDescription)")
                }
            }
        }
    }

    /// Launches the catalogue app on one page in one variant, and audits each screenful of it, scrolling down until
    /// the page's own scroll bar says it is at the end or is one page long, each finding counted by Tally. Returns
    /// the findings and how many screenfuls the page took; a drag that leaves the page short of its end fails.
    @MainActor private func audit(_ page: String, in variant: Variant) throws -> ([AuditFinding], Int) {
        let app = XCUIApplication()
        app.launchArguments = [
            "-page", page, "-variant", variant.name,
            "-UIPreferredContentSizeCategoryName", UIContentSizeCategory(variant.text).rawValue,
        ]
        app.launch()
        let scroll = app.scrollViews.firstMatch
        // A board's page not yet drawn would read as one that fits, and be audited only as far as it showed; a
        // screen's preview is audited as it is shown, in one screenful.
        let board = Catalogue.boards.contains { $0.name == page }
        guard !board || scroll.waitForExistence(timeout: 60) else {
            throw AuditError.notDrawn
        }
        // The page's own scroll bar, which says how far down it is; a sample's own list has its own, further in.
        let bar = scroll.children(matching: .other)
            .matching(NSPredicate(format: "label BEGINSWITH %@", "Vertical scroll bar")).firstMatch
        let navigation = app.navigationBars.firstMatch
        let tally = Tally(
            screen: app.frame, bar: navigation.exists ? navigation.frame.maxY : app.frame.minY,
            drag: (board ? scroll.frame.height : app.frame.height) * Self.drag)
        // A page that fits on the screen has nowhere to scroll: its bar says "1 page".
        let fits = !bar.exists || (Int(bar.label.filter(\.isNumber)) ?? 0) <= 1
        var down = fits ? 100 : Self.readPercent(bar)
        var way: [Int] = [down]
        for screenful in 1...Self.screenfuls {
            for types in Self.passes {
                try app.performAccessibilityAudit(for: types) { issue in
                    tally.add(AuditFinding(issue), at: issue.element?.frame, first: screenful == 1)
                    if let tall = tally.uncounted.popLast() {
                        let cut = "an element \(Int(tall)) pt tall is cut, more than screenfuls overlap"
                        XCTFail("\(page) in \(variant.name): \(cut): shorten AccessibilityAuditTests.drag")
                    }
                    return true
                }
            }
            if down >= 100 {
                return (tally.found, screenful)
            }
            scrollDown(scroll)
            let now = Self.readPercent(bar)
            way.append(now)
            if now <= down {
                XCTFail("\(page) in \(variant.name): a drag did not move the page down, at \(way)% of it")
                return (tally.found, screenful)
            }
            down = now
        }
        XCTFail("\(page) in \(variant.name) still scrolls after \(Self.screenfuls) screenfuls, at \(way)% of it")
        return (tally.found, Self.screenfuls)
    }

    /// How far down the page is, by its scroll bar's value: "0%" at the top to "100%" at the end.
    @MainActor private static func readPercent(_ bar: XCUIElement) -> Int {
        Int((bar.value as? String ?? "").filter(\.isNumber)) ?? 0
    }

    /// How far each drag moves the page, as a share of its scroll view's height: half, so two screenfuls overlap by
    /// more than any element the audit flags is tall, and each is seen whole in one of them (Tally fails one that is
    /// not).
    static let drag: CGFloat = 0.5

    /// Drags the page down by drag of its height on the strip the app lays down its left edge when it shows a page
    /// alone (BoardPage), which scrolls the page itself by the drag's length: a sample's own sheet or list takes a
    /// drag on the page.
    @MainActor private func scrollDown(_ scroll: XCUIElement) {
        let start = scroll.coordinate(withNormalizedOffset: CGVector(dx: 0.004, dy: 0.5 + Self.drag / 2))
        let end = scroll.coordinate(withNormalizedOffset: CGVector(dx: 0.004, dy: 0.5 - Self.drag / 2))
        start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.1)
    }

    /// Writes one page and variant's findings for tools/cmd/accessibility, or fails on each when no folder is named.
    @MainActor private func report(
        _ found: [AuditFinding], of page: String, in variant: Variant, screenfuls: Int, since start: Date
    ) throws {
        guard let folder = ProcessInfo.processInfo.environment["AUDIT_FINDINGS"] else {
            for finding in found {
                XCTFail("\(page) in \(variant.name): \(finding.rule): \(finding.message)")
            }
            return
        }
        let report = AuditReport(
            page: page, variant: variant.name, rules: Self.rules.map(\.name), findings: found,
            screenfuls: screenfuls, seconds: Int(Date.now.timeIntervalSince(start).rounded()))
        let file = URL(fileURLWithPath: folder).appendingPathComponent("\(page)-\(variant.name).json")
        try FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
        try JSONEncoder().encode(report).write(to: file)
    }
}

/// The findings on one page in one variant: every sighting of a finding on an element the screen shows whole, clear of
/// the navigation bar, whose blur makes contrast under it change from run to run. One the screen's bottom or the bar
/// cuts is left for the screenful that shows it whole, unless it is taller than the screen; one within the bar's
/// height is the bar's own only on the first screenful, before the page scrolls under it. A finding two screenfuls
/// show counts twice: neither its element's place nor its label tells it apart reproducibly, since the passes that try
/// other text sizes move the page under it and the system names an inline symbol in one screenful and draws it as a
/// glyph in the next. A finding that names no element counts once. One cut on the screen that is taller than two
/// screenfuls overlap may be whole in neither, so it goes to uncounted, which the audit fails.
@MainActor final class Tally {
    private(set) var found: [AuditFinding] = []
    /// The heights of cut elements too tall to be sure a screenful shows them whole.
    var uncounted: [CGFloat] = []
    private var unplaced: Set<String> = []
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
    func add(_ finding: AuditFinding, at frame: CGRect?, first: Bool) {
        guard let frame else {
            if unplaced.insert(finding.rule + finding.message).inserted {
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
        found.append(finding)
    }
}

/// Why a page's audit could not run.
enum AuditError: Error {
    /// The board page's scroll view did not appear after the app launched.
    case notDrawn
}

/// What one page in one variant gave the audit: the rules it ran, what each found, and what it took.
struct AuditReport: Encodable {
    let page: String
    let variant: String
    let rules: [String]
    let findings: [AuditFinding]
    /// How many screenfuls the page took, and how long, for a run's time to be read by page.
    let screenfuls: Int
    let seconds: Int
}

/// One finding: its audit type's rule name, and what it says of which element.
struct AuditFinding: Encodable {
    let rule: String
    let message: String

    /// The issue as a finding: its audit type's rule, and what it says of which element.
    @MainActor init(_ issue: XCUIAccessibilityAuditIssue) {
        rule = AccessibilityAuditTests.rules.first { $0.type == issue.auditType }?.name ?? "unknown"
        let label = issue.element.map { $0.label.isEmpty ? "an element with no label" : $0.label } ?? "no element"
        // One line, as tools/cmd/accessibility prints each finding: a label of several lines reads as one.
        message = "\(issue.compactDescription): \(label)".split(whereSeparator: \.isNewline).joined(separator: " ")
    }
}

// The audit's shards, AccessibilityAuditTests.shards of them, one class each so parallel testing can split them.
final class AuditShard0: AccessibilityAuditTests { @MainActor func testShard() { audit(shard: 0) } }
final class AuditShard1: AccessibilityAuditTests { @MainActor func testShard() { audit(shard: 1) } }
final class AuditShard2: AccessibilityAuditTests { @MainActor func testShard() { audit(shard: 2) } }
final class AuditShard3: AccessibilityAuditTests { @MainActor func testShard() { audit(shard: 3) } }
final class AuditShard4: AccessibilityAuditTests { @MainActor func testShard() { audit(shard: 4) } }
final class AuditShard5: AccessibilityAuditTests { @MainActor func testShard() { audit(shard: 5) } }
final class AuditShard6: AccessibilityAuditTests { @MainActor func testShard() { audit(shard: 6) } }
final class AuditShard7: AccessibilityAuditTests { @MainActor func testShard() { audit(shard: 7) } }
final class AuditShard8: AccessibilityAuditTests { @MainActor func testShard() { audit(shard: 8) } }
final class AuditShard9: AccessibilityAuditTests { @MainActor func testShard() { audit(shard: 9) } }
final class AuditShard10: AccessibilityAuditTests { @MainActor func testShard() { audit(shard: 10) } }
final class AuditShard11: AccessibilityAuditTests { @MainActor func testShard() { audit(shard: 11) } }
