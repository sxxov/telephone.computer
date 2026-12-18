import DesignSystem
import Foundation
import UIKit
import XCTest

/// Each board's page and each feature screen's preview, audited for accessibility (RFC 9.3) by every audit type
/// Xcode has, in each variant its snapshots draw in. The catalogue app is launched once a page and variant, on the
/// page alone, by its name, at the variant's appearance and text size; the audit runs on each screenful, scrolling
/// down until the page ends. With AUDIT_FINDINGS naming a folder (TEST_RUNNER_AUDIT_FINDINGS through xcodebuild, as
/// test:ios-l3 sets it), each page and variant's findings are written there, and tools/cmd/accessibility fails on each
/// one; without it, each finding fails the test. The class is nonisolated, as XCTestCase is, and its tests drive the
/// app from the main actor.
nonisolated class AccessibilityAuditTests: XCTestCase {
    /// Each audit type iOS has, by its rule name in the reports. The audit runs all of them, `.all`; a finding of a
    /// type this leaves out counts as "unknown" and fails like any other finding.
    static let rules: [(type: XCUIAccessibilityAuditType, name: String)] = [
        (.contrast, "contrast"), (.dynamicType, "dynamicType"), (.elementDetection, "elementDetection"),
        (.hitRegion, "hitRegion"), (.sufficientElementDescription, "sufficientElementDescription"),
        (.textClipped, "textClipped"), (.trait, "trait"),
    ]

    /// Contrast gets its own time budget. The checks that use the current screenful run before any that change
    /// Dynamic Type, since those passes can move the page.
    static let passes: [XCUIAccessibilityAuditType] = {
        let asItIs: XCUIAccessibilityAuditType = [
            .elementDetection, .hitRegion, .sufficientElementDescription, .trait,
        ]
        return [
            .contrast, asItIs, .textClipped,
            XCUIAccessibilityAuditType.all.subtracting(asItIs).subtracting([.contrast, .textClipped]),
        ]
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
    /// hands to Simulator clones as each comes free. Smaller shards let a clone finish without waiting for another
    /// to audit all the slow pages.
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
                    try report(audit(page, in: variant), of: page, in: variant, since: start)
                } catch {
                    // No report, so tools/cmd/accessibility fails the run too; the next page still runs.
                    XCTFail("\(page) in \(variant.name): the audit did not finish: \(error.localizedDescription)")
                }
            }
        }
    }

    /// Launches the catalogue app on one page in one variant, and audits each screenful of it, scrolling down until
    /// the page's own scroll bar says it is at the end or is one page long, each finding counted by Tally. A screen
    /// pages like a board, so text its bottom bar covers at the largest text counts where it scrolls clear. Returns
    /// the tally, how many screenfuls the page took, and the clipping sightings before filtering.
    @MainActor private func audit(_ page: String, in variant: Variant) throws -> AuditRun {
        let app = Self.makeApp(page, in: variant)
        app.launch()
        let board = Catalogue.boards.contains { $0.name == page }
        // A board's page not yet drawn would read as one that fits, and be audited only as far as it showed; a
        // screen may have no page, and then fits.
        guard !board || app.scrollViews.firstMatch.waitForExistence(timeout: 60) else {
            throw AuditError.notDrawn
        }
        try Self.waitUntilShown(board ? app.scrollViews.firstMatch : app.windows.firstMatch)
        let scroll = board ? app.scrollViews.firstMatch : try Self.findScreenPage(of: app)
        // The page's own scroll bar, which says how far down it is; a sample's own list has its own, further in.
        let bar = scroll.children(matching: .other)
            .matching(NSPredicate(format: "label BEGINSWITH %@", Self.scrollBarPrefix)).firstMatch
        let navigation = app.navigationBars.firstMatch
        let screen = board ? scroll.frame : app.frame
        // A page that fits on the screen has nowhere to scroll: its bar says "1 page".
        let fits = !bar.exists || (Int(bar.label.filter(\.isNumber)) ?? 0) <= 1
        // XCTest shows no safe area, and a board page's frame starts under the status bar; the page's scroll bar is
        // inset by the safe area UIKit gives the page, so its top is the safe area's, and on a screen its bottom is
        // the top of the screen's bottom bar. A board's page runs to the screen's foot, where nothing covers it.
        let top = Paging.findTop(
            of: screen, navigationBottom: navigation.exists ? navigation.frame.maxY : nil,
            safeAreaTop: fits ? nil : bar.frame.minY)
        let bottom = Paging.findBottom(of: screen, safeAreaBottom: fits || board ? nil : bar.frame.maxY)
        let room = bottom - top
        let tallest = fits ? 0 : try Self.measureTallest(scroll, within: room)
        guard let paging = Paging(room: room, tallest: tallest, longest: screen.height * Self.longestDrag) else {
            throw AuditError.tooTall(tallest)
        }
        let tally = Tally(screen: screen, top: top, bottom: bottom, overlap: paging.overlap)
        var down = fits ? 100 : Self.readPercent(bar)
        var way: [Int] = [down]
        var sightings: [AuditSighting] = []
        for screenful in 1...Self.screenfuls {
            // The drag to the next stop, from where the texts start at this one, before the passes that try other text
            // sizes move the page: the strip sets the next stop from this one, not from where the passes leave it.
            let drag = down >= 100 ? 0 : try Self.findDrag(paging, from: scroll, on: screen)
            try XCTContext.runActivity(named: "Screenful \(screenful), \(down)% down") { _ in
                let place = Screenful(isFirst: screenful == 1, isLast: down >= 100)
                try auditScreenful(app, tally: tally, on: place, bar: bar, sightings: &sightings)
            }
            while let tall = tally.uncounted.popLast() {
                let cut = "an element \(Int(tall)) pt tall is cut, more than the \(Int(paging.overlap)) pt overlap"
                XCTFail("\(page) in \(variant.name): \(cut), tallest measured \(Int(tallest)) pt")
            }
            if down >= 100 {
                return AuditRun(tally: tally, screenfuls: screenful, sightings: sightings)
            }
            scrollDown(board ? scroll : app.windows.firstMatch, by: drag / screen.height)
            let now = Self.readPercent(bar)
            way.append(now)
            if now <= down {
                XCTFail("\(page) in \(variant.name): a drag did not move the page down, at \(way)% of it")
                return AuditRun(tally: tally, screenfuls: screenful, sightings: sightings)
            }
            down = now
        }
        XCTFail("\(page) in \(variant.name) still scrolls after \(Self.screenfuls) screenfuls, at \(way)% of it")
        return AuditRun(tally: tally, screenfuls: Self.screenfuls, sightings: sightings)
    }

    @MainActor private func auditScreenful(
        _ app: XCUIApplication, tally: Tally, on screenful: Screenful, bar: XCUIElement,
        sightings: inout [AuditSighting]
    ) throws {
        for types in Self.passes {
            var issues: [XCUIAccessibilityAuditIssue] = []
            let rules = Self.rules.filter { types.contains($0.type) }.map(\.name).joined(separator: ", ")
            try XCTContext.runActivity(named: rules) { _ in
                try app.performAccessibilityAudit(for: types) { issue in
                    issues.append(issue)
                    return true
                }
            }
            let hasClipping = types.contains(.textClipped) && !issues.isEmpty
            let percent = hasClipping && bar.exists ? Self.readPercent(bar) : 0
            for issue in issues {
                let observation = try AuditObservation(issue)
                let finding = observation.finding
                let frame = observation.element?.frame
                if issue.auditType == .textClipped {
                    sightings.append(AuditSighting(finding: finding, frame: frame, percent: percent))
                }
                try tally.add(finding, at: frame, on: screenful, identity: observation.element?.identify())
            }
        }
    }

    /// The catalogue app, to launch on one page alone in one variant, at the variant's appearance and text size.
    /// stall, when above zero, keeps the app busy that long after each text size change, as a loaded host does.
    @MainActor static func makeApp(_ page: String, in variant: Variant, stall: TimeInterval = 0) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = [
            "-page", page, "-variant", variant.name,
            "-UIPreferredContentSizeCategoryName", UIContentSizeCategory(variant.text).rawValue,
        ]
        if stall > 0 {
            app.launchArguments += ["-stall", String(stall)]
        }
        return app
    }

    /// Waits until the page, which spans the screen when shown (a board's scroll view, or a screen's window), is shown
    /// at the screen's size. XCTest reads each frame through the transform SpringBoard gives the app's window as it
    /// zooms the app in, and a launch on a loaded host returns, the app idle and its page drawn, before that zoom has
    /// even begun: every frame the audit measures would be a third of its size.
    @MainActor static func waitUntilShown(_ page: XCUIElement) throws {
        guard page.wait(for: \.frame, toEqual: try readScreenBounds(), timeout: 60) else {
            throw AuditError.notShown(page.frame)
        }
    }

    /// A screen's page: its scroll view that spans the screen, the one AuditedScreen moves, or none, and then the
    /// screen fits. A list inside the screen is part of what a screenful shows, as a sample's own list is on a board:
    /// an open reply sheet's options at the largest text scroll in a room too short for a drag to page them.
    @MainActor private static func findScreenPage(of app: XCUIApplication) throws -> XCUIElement {
        let screen = try readScreenBounds()
        return app.scrollViews.allElementsBoundByIndex.first { $0.frame == screen }
            ?? app.scrollViews.matching(NSPredicate(value: false)).firstMatch
    }

    /// The runner shares the app's screen, and a page the app shows spans it.
    @MainActor static func readScreenBounds() throws -> CGRect {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        guard let bounds = scenes.first?.screen.bounds else {
            throw AuditError.noScreen
        }
        return bounds
    }

    /// How far down the page is, by its scroll bar's value: "0%" at the top to "100%" at the end.
    @MainActor private static func readPercent(_ bar: XCUIElement) -> Int {
        Int((bar.value as? String ?? "").filter(\.isNumber)) ?? 0
    }

    private static let longestDrag: CGFloat = 0.5
    private static let scrollBarPrefix = "Vertical scroll bar"

    /// The board's stack includes offscreen elements. Anonymous containers and scroll bars can span the page.
    @MainActor private static func measureTallest(_ scroll: XCUIElement, within room: CGFloat) throws -> CGFloat {
        var tallest: CGFloat = 0
        var unread: [any XCUIElementSnapshot] = [try scroll.snapshot()]
        while let element = unread.popLast() {
            unread += element.children
            let bar = element.label.hasPrefix(Self.scrollBarPrefix) || element.label.hasPrefix("Horizontal scroll bar")
            let container = element.label.isEmpty && (element.elementType == .other || !element.children.isEmpty)
            if element.frame.height < room, !bar, !container {
                tallest = max(tallest, element.frame.height)
            }
        }
        return tallest
    }

    /// The drag to the page's next stop: paging's, shortened where it would stop a text's top on the screen's top edge
    /// (Paging.edge), by where each text on the page starts now.
    @MainActor private static func findDrag(
        _ paging: Paging, from page: XCUIElement, on screen: CGRect
    ) throws -> CGFloat {
        var tops: [CGFloat] = []
        var unread: [any XCUIElementSnapshot] = [try page.snapshot()]
        while let element = unread.popLast() {
            unread += element.children
            if element.elementType == .staticText {
                tops.append(element.frame.minY)
            }
        }
        guard let drag = Paging.findDrag(paging.drag, clearing: tops, below: screen.minY) else {
            throw AuditError.noClearStop
        }
        return drag
    }

    /// Drags the page down by a share of its height on its AuditStrip, which moves it to an exact stop and holds it
    /// there across the audit's passes, so every run audits the same frames. A drag's own scrolling stops a point or
    /// two either way from run to run, and Xcode's contrast audit hangs at some stops: NetworksScreen.WhatsApp at the
    /// largest text, its subtitle's frame starting at y 5.7 under the status bar, failed with "Audit failed to complete
    /// in time" on 13 of 13 visits and passed on all 47 visits 2 pt either side of it (2026-12-14). Why that offset
    /// hangs is unknown.
    @MainActor private func scrollDown(_ page: XCUIElement, by share: CGFloat) {
        let start = page.coordinate(withNormalizedOffset: CGVector(dx: 0.004, dy: 0.5 + share / 2))
        let end = page.coordinate(withNormalizedOffset: CGVector(dx: 0.004, dy: 0.5 - share / 2))
        start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.1)
    }

    /// Writes one page and variant's findings for tools/cmd/accessibility, or fails on each when no folder is named.
    @MainActor private func report(
        _ run: AuditRun, of page: String, in variant: Variant, since start: Date
    ) throws {
        guard let folder = ProcessInfo.processInfo.environment["AUDIT_FINDINGS"] else {
            for finding in run.tally.found {
                XCTFail("\(page) in \(variant.name): \(finding.rule): \(finding.message)")
            }
            return
        }
        let report = AuditReport(
            page: page, variant: variant.name, rules: Self.rules.map(\.name), findings: run.tally.found,
            screenfuls: run.screenfuls, seconds: Int(Date.now.timeIntervalSince(start).rounded()),
            sightings: run.sightings)
        let file = URL(fileURLWithPath: folder).appendingPathComponent("\(page)-\(variant.name).json")
        try FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
        try JSONEncoder().encode(report).write(to: file)
    }
}

private struct AuditRun {
    let tally: Tally
    let screenfuls: Int
    let sightings: [AuditSighting]
}

/// Why a page's audit could not run.
enum AuditError: LocalizedError {
    case notDrawn
    case notShown(CGRect)
    case noScreen
    case noElementIdentity
    case tooTall(CGFloat)
    case noClearStop

    var errorDescription: String? {
        switch self {
        case .notDrawn: "The board's scroll view did not appear"
        case .notShown(let frame): "The page stayed at \(frame), not the screen's size"
        case .noScreen: "The test runner has no window scene to read the screen's size from"
        case .noElementIdentity: "XCTest did not expose the audit element's identity in its query diagnostics"
        case .tooTall(let height): "An element \(Int(height)) pt tall leaves no room to page"
        case .noClearStop: "Every drag leaves a text's top on the screen's top edge"
        }
    }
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
    let sightings: [AuditSighting]
}

/// One finding: its audit type's rule name, and what it says of which element.
struct AuditFinding: Encodable, Hashable {
    let rule: String
    let message: String
}

/// An observation before the viewport filter, to track clipping as the text-size pass moves the page.
struct AuditSighting: Encodable {
    let finding: AuditFinding
    let frame: CGRect?
    let percent: Int
}

@MainActor private struct AuditObservation {
    let finding: AuditFinding
    let element: AuditElement?

    init(_ issue: XCUIAccessibilityAuditIssue) throws {
        element = try issue.element.map(AuditElement.init)
        let rule = AccessibilityAuditTests.rules.first { $0.type == issue.auditType }?.name ?? "unknown"
        let label = element.map { $0.label.isEmpty ? "an element with no label" : $0.label } ?? "no element"
        // One line, as tools/cmd/accessibility prints each finding: a label of several lines reads as one.
        let message = "\(issue.compactDescription): \(label)".split(whereSeparator: \.isNewline).joined(separator: " ")
        finding = AuditFinding(rule: rule, message: message)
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
