import DesignSystem
import SnapshotTesting
import SwiftUI
import Testing
import UIKit

/// Every catalogue sample as an image (RFC 9.3), in light, dark and the largest text, compared with its image in
/// __Snapshots__/BoardSnapshotTests beside this file, named by its board, its place on the board and the appearance
/// ("Bubble.2-dark.png"): a sample whose pixels change fails here, and its new image is what the art director reviews.
/// Each sample draws alone, so none outgrows the window at the largest text, and in the catalogue app's own window,
/// the only place Liquid Glass and the system's controls draw. An image no sample draws any more fails the run.
/// SNAPSHOT_TESTING_RECORD=all (TEST_RUNNER_SNAPSHOT_TESTING_RECORD through xcodebuild) rewrites the images.
@MainActor
struct BoardSnapshotTests {
    @Test func everySampleMatchesItsImages() throws {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let window = try #require(scenes.first?.keyWindow)
        var compared: Set<String> = []
        for board in Catalogue.boards {
            for index in 0..<board.sampleCount {
                for variant in Variant.all {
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
                    compared.insert("\(board.name).\(index + 1)-\(variant.name).png")
                }
            }
        }
        try expectNoImageLeftOver(compared: compared, suite: "BoardSnapshotTests")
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
