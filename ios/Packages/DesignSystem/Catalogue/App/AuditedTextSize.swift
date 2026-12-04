import SwiftUI
import UIKit

/// The text size a page shown for the accessibility audit has applied, and the hold that waits for it. Xcode's
/// Dynamic Type audit runs inside the app: for each text size it sets the size, posts the size change, runs the main
/// run loop for a fixed tenth of a second, lays the page out and reads each text's font. SwiftUI applies a size only
/// on a run loop turn, so an app that gets no time in that tenth (a loaded host deschedules it) is read at the size
/// before, and every text on the screen reads as not following Dynamic Type. Holding the size change until the page
/// has applied it makes the read wait on that, not on the clock.
@MainActor enum AuditedTextSize {
    /// The text size the page last laid out at.
    static var applied: DynamicTypeSize?

    /// How long a size change may take to apply before the app stops: a page that never applies one cannot be audited.
    private static let deadline: TimeInterval = 10

    /// A run loop pass returns only when a source fires, so the wait rechecks `applied` at least this often.
    private static let slice: TimeInterval = 0.01

    /// Holds each size change until the page has applied it. stall, when above zero, then keeps the main thread busy
    /// that long after each change, as a loaded host does, so a test can show the audit does not depend on the time it
    /// gives the app.
    static func holdSizeChanges(stall: TimeInterval) {
        NotificationCenter.default.addObserver(
            forName: UIContentSizeCategory.didChangeNotification, object: nil, queue: nil
        ) { notification in
            let category = notification.userInfo?[UIContentSizeCategory.newValueUserInfoKey] as? UIContentSizeCategory
            MainActor.assumeIsolated {
                if let category, let size = DynamicTypeSize(category) {
                    waitUntilApplied(size)
                }
                if stall > 0 {
                    DispatchQueue.main.async {
                        Thread.sleep(forTimeInterval: stall)
                    }
                }
            }
        }
    }

    private static func waitUntilApplied(_ size: DynamicTypeSize) {
        let end = Date.now.addingTimeInterval(deadline)
        while applied != size {
            guard Date.now < end else {
                preconditionFailure("The page did not apply a text size in time")
            }
            RunLoop.main.run(mode: .default, before: .now.addingTimeInterval(slice))
        }
    }
}

/// Records the text size the page lays out at, for AuditedTextSize to wait on.
struct AppliedTextSize: ViewModifier {
    @Environment(\.dynamicTypeSize) private var size

    func body(content: Content) -> some View {
        content.onChange(of: size, initial: true) { _, now in
            AuditedTextSize.applied = now
        }
    }
}
