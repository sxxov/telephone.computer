import DesignSystem
import SnapshotTesting
import SwiftUI
import Testing
import UIKit

/// Every catalogue sample as an image (RFC 9.3), in light, dark and the largest text, compared with its image in
/// __Snapshots__/BoardSnapshotTests beside this file, named by its board, its place on the board and the appearance
/// ("Bubble.2-dark.png"): a sample whose pixels change fails here, and its new image is what the art director reviews.
/// Each sample draws alone, so none outgrows the window at the largest text, and in the catalogue app's own window,
/// the only place Liquid Glass and the system's controls draw. SNAPSHOT_TESTING_RECORD=all
/// (TEST_RUNNER_SNAPSHOT_TESTING_RECORD through xcodebuild) rewrites the images.
@MainActor
struct BoardSnapshotTests {
    /// An appearance a sample is drawn in, by the name its image takes, and the text size it draws at.
    private struct Variant {
        let name: String
        let style: UIUserInterfaceStyle
        let text: DynamicTypeSize

        var traits: UITraitCollection {
            UITraitCollection { traits in
                traits.userInterfaceStyle = style
                traits.preferredContentSizeCategory = UIContentSizeCategory(text)
            }
        }
    }

    private static let variants = [
        Variant(name: "light", style: .light, text: .large),
        Variant(name: "dark", style: .dark, text: .large),
        Variant(name: "largestText", style: .light, text: .accessibility5),
    ]

    @Test func everySampleMatchesItsImages() throws {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let window = try #require(scenes.first?.keyWindow)
        for board in Catalogue.boards {
            for index in 0..<board.sampleCount {
                for variant in Self.variants {
                    let sample = board.sample(index).environment(\.dynamicTypeSize, variant.text)
                    let size = measured(sample, in: window)
                    assertSnapshot(
                        of: sample,
                        as: .image(
                            drawHierarchyInKeyWindow: true, perceptualPrecision: 0.98,
                            layout: .fixed(width: size.width, height: size.height), traits: variant.traits),
                        named: "\(index + 1)-\(variant.name)",
                        testName: board.name
                    )
                }
            }
        }
    }

    /// A sample's size, measured in the window, as a screen's view is: the system's text field measures its words only
    /// once it is in a window, so a sample measured apart would draw a grown composer at one line. The text size goes
    /// through the environment, which reaches the view before it is measured, where the traits do not.
    private func measured(_ sample: some View, in window: UIWindow) -> CGSize {
        window.frame = window.screen.bounds
        let controller = UIHostingController(rootView: sample)
        // The window's safe area is the screen's; a sample's size is its own.
        controller.safeAreaRegions = []
        window.rootViewController = controller
        controller.view.frame = CGRect(x: 0, y: 0, width: Catalogue.width, height: window.bounds.height)
        controller.view.layoutIfNeeded()
        let size = controller.sizeThatFits(in: CGSize(width: Catalogue.width, height: 0))
        window.rootViewController = nil
        return size
    }
}
