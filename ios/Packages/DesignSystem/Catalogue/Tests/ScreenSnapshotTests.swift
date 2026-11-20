import Chats
import SnapshotTesting
import SwiftUI
import Testing
import UIKit

extension Snapshots {
    /// Every feature screen's preview as an image (RFC 9.3), on the whole phone in light, dark and the largest text,
    /// compared with its image in __Snapshots__/ScreenSnapshotTests beside this file, named by its screen, its state
    /// and the appearance ("InboxList.TwoChats-dark.png"). A screen is drawn as the app's window shows it, safe area
    /// and all, once the core's fake has filled it. An image no screen draws any more fails the run.
    /// SNAPSHOT_TESTING_RECORD (TEST_RUNNER_SNAPSHOT_TESTING_RECORD through xcodebuild) rewrites the images.
    @MainActor
    struct ScreenSnapshotTests {
        /// Each feature screen's previews, by screen and state, in the order a person meets them. tools/catalogue fails
        /// on a preview in ios/Packages/Features that this list leaves out.
        static let screens = [
            CatalogueScreen("InboxList", "TwoChats", InboxListTwoChats()),
            CatalogueScreen("InboxList", "Failed", InboxListFailed()),
        ]

        /// How many turns of the main run loop a screen may take to settle: a screen that is still changing after them
        /// fails, rather than being drawn half filled.
        private static let turns = 50

        /// How many turns in a row a screen's drawing stays the same before it counts as settled.
        private static let still = 3

        @Test func everyScreenMatchesItsImages() async throws {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            let window = try #require(scenes.first?.keyWindow)
            window.frame = window.screen.bounds
            var compared: Set<String> = []
            for screen in Self.screens {
                for variant in Variant.all {
                    let controller = UIHostingController(rootView: variant.sized(screen.view))
                    variant.apply(to: &controller.traitOverrides)
                    window.rootViewController = controller
                    let image = try await settled(controller.view, screen: "\(screen.screen).\(screen.state)")
                    window.rootViewController = nil
                    let name = "\(screen.state)-\(variant.name)"
                    assertSnapshot(
                        of: image, as: .image(perceptualPrecision: Variant.precision), named: name,
                        testName: screen.screen)
                    compared.insert(imageName(screen.screen, name))
                }
            }
            try expectNoImageLeftOver(compared: compared)
        }

        /// The view's drawing once it has stopped changing. A screen fills from the core's stream in a task, which
        /// starts only once the view is in the window, so its first drawing is empty: each turn lets the main actor's
        /// tasks run, then the run loop and the render, and draws again.
        private func settled(_ view: UIView, screen: String) async throws -> UIImage {
            let renderer = UIGraphicsImageRenderer(bounds: view.bounds)
            var last = Data()
            var unchanged = 0
            for _ in 0..<Self.turns {
                await Task.yield()
                render(view)
                let image = renderer.image { _ in _ = view.drawHierarchy(in: view.bounds, afterScreenUpdates: true) }
                let data = try #require(image.pngData())
                unchanged = data == last ? unchanged + 1 : 0
                if unchanged == Self.still {
                    return image
                }
                last = data
            }
            Issue.record("\(screen) still changed after \(Self.turns) turns of the run loop")
            return renderer.image { _ in _ = view.drawHierarchy(in: view.bounds, afterScreenUpdates: true) }
        }

        /// One turn of the main run loop, without waiting, then the view's layout and the render it commits: what
        /// SwiftUI changed since the last turn reaches the screen. The run loop turns only outside an async context.
        private func render(_ view: UIView) {
            RunLoop.main.run(until: .now)
            view.layoutIfNeeded()
            CATransaction.flush()
        }
    }
}

/// One feature screen's preview, by its screen and the state it shows: the preview's own view, which the snapshot
/// draws as the preview does.
struct CatalogueScreen {
    let screen: String
    let state: String
    let view: AnyView

    init(_ screen: String, _ state: String, _ view: some View) {
        self.screen = screen
        self.state = state
        self.view = AnyView(view)
    }
}
