import DesignSystem
import UIKit
import XCTest

/// Each board's page and each feature screen's preview, audited for accessibility (RFC 9.3) in each variant its
/// snapshots draw in: the catalogue app is launched on the page alone, by its name, at the variant's appearance and
/// text size, and each issue Xcode's audit finds (a control with no label, a target too small, clipped text) fails
/// the run, in an activity named by the page and the variant. The audit sees only the screenful the page opens on, so
/// a board's samples below it are not audited yet. The class is nonisolated, as XCTestCase is, and its tests drive
/// the app from the main actor.
nonisolated final class AccessibilityAuditTests: XCTestCase {
    @MainActor func testEveryPagePassesTheAudit() {
        continueAfterFailure = true
        let pages = Catalogue.boards.map(\.name) + CatalogueScreen.all.map(\.id)
        for page in pages {
            for variant in Variant.all {
                XCTContext.runActivity(named: "\(page) in \(variant.name)") { _ in
                    audit(page, in: variant)
                }
            }
        }
    }

    /// Launches the catalogue app on one page in one variant, and audits what it shows.
    @MainActor private func audit(_ page: String, in variant: Variant) {
        let app = XCUIApplication()
        app.launchArguments = [
            "-page", page, "-variant", variant.name,
            "-UIPreferredContentSizeCategoryName", UIContentSizeCategory(variant.text).rawValue,
        ]
        app.launch()
        do {
            try app.performAccessibilityAudit()
        } catch {
            XCTFail("\(page) in \(variant.name): the audit did not run: \(error)")
        }
    }
}
