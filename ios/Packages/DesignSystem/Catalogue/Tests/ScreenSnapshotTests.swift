import Chats
import SnapshotTesting
import SwiftUI
import Testing
import UIKit

extension Snapshots {
    /// Every feature screen's preview as an image (RFC 9.3), on the whole phone in light, dark and the largest text,
    /// compared with its image in __Snapshots__/ScreenSnapshotTests beside this file, named by its screen, its state
    /// and the appearance ("ChatsScreen.OneScreen-dark.png"). A screen is drawn as the app's window shows it, safe area
    /// and all, once the core's fake has filled it. An image no screen draws any more fails the full run.
    /// SNAPSHOT_TESTING_RECORD (TEST_RUNNER_SNAPSHOT_TESTING_RECORD through xcodebuild) rewrites the images.
    @MainActor
    struct ScreenSnapshotTests {
        /// How long a screen may take to settle: a screen still changing after it fails, rather than being drawn half
        /// filled. It is time, not turns, since a turn takes from tens of milliseconds to seconds as the host's load
        /// changes.
        private static let limit: Duration = .seconds(30)

        /// How many turns in a row, and for how long, a screen's drawing stays the same before it counts as settled. A
        /// Liquid Glass control draws a first image, its rim a step off, for about a third of a second after the first
        /// capture, then its settled one: fast turns can see the first image several times in a row, and a slow host
        /// sees it for one or two turns. Only an image that holds for both is the settled one.
        private static let still = 3
        private static let stillFor: Duration = .seconds(1)

        /// The clock a screen formats its times by, so its images do not change with the host's locale or zone.
        private static let locale = Locale(identifier: "en_US")
        private static let timeZone = TimeZone.gmt

        @Test func everyScreenMatchesItsImages() async throws {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            let window = try #require(scenes.first?.keyWindow)
            window.frame = window.screen.bounds
            // A progress indicator turns for as long as its screen waits, so the frame a capture caught would change
            // from run to run. With the window's clock stopped, every Core Animation animation draws its first frame.
            window.layer.speed = .zero
            defer { window.layer.speed = 1 }
            let selected = Snapshots.selectedPages
            var compared: Set<String> = []
            for screen in CatalogueScreen.all where selected?.contains(screen.id) ?? true {
                for variant in Variant.all {
                    let pinned = variant.sized(screen.view)
                        .environment(\.locale, Self.locale)
                        .environment(\.timeZone, Self.timeZone)
                    let controller = UIHostingController(rootView: pinned)
                    variant.apply(to: &controller.traitOverrides)
                    window.rootViewController = controller
                    let image = try await captureSettled(controller.view, screen: screen.id)
                    window.rootViewController = nil
                    let name = "\(screen.state)-\(variant.name)"
                    assertSnapshot(
                        of: image, as: .image(perceptualPrecision: Variant.precision), named: name,
                        testName: screen.screen)
                    compared.insert(formatImageName(screen.screen, name))
                }
            }
            if selected == nil {
                try expectNoImageLeftOver(compared: compared)
            }
        }

        /// The view's drawing once it has stopped changing. A screen fills from the core's stream in a task, which
        /// starts only once the view is in the window, so its first drawing is empty: each turn lets the main actor's
        /// tasks run, then the run loop and the render, and draws again.
        private func captureSettled(_ view: UIView, screen: String) async throws -> UIImage {
            let renderer = UIGraphicsImageRenderer(bounds: view.bounds)
            let clock = ContinuousClock()
            let start = clock.now
            var last = Data()
            var unchanged = 0
            var since = start
            while clock.now - start < Self.limit {
                await Task.yield()
                render(view)
                let image = renderer.image { _ in _ = view.drawHierarchy(in: view.bounds, afterScreenUpdates: true) }
                let data = try #require(image.pngData())
                if data == last {
                    unchanged += 1
                } else {
                    unchanged = 0
                    since = clock.now
                    last = data
                }
                if unchanged >= Self.still && clock.now - since >= Self.stillFor {
                    return image
                }
            }
            Issue.record("\(screen) still changed after \(Self.limit)")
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
