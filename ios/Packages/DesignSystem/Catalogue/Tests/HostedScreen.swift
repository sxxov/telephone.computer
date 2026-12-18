import Foundation
import UIKit

/// HostedScreen waits on a screen a test hosts in the catalogue app's window, as the app draws it: the screen lays out
/// and draws only as the main run loop turns, and the run loop turns only outside an async context.
@MainActor enum HostedScreen {
    /// How long the screen may take to show a change, its motion included.
    private static let limit: Duration = .seconds(10)

    /// Turns the main run loop until find gives a value or the limit passes.
    static func waitFor<Value>(_ find: () -> Value?) async -> Value? {
        let clock = ContinuousClock()
        let start = clock.now
        while clock.now - start < limit {
            if let value = find() { return value }
            await Task.yield()
            turnRunLoop()
        }
        return find()
    }

    /// Lets the main run loop turn for a moment: the run loop turns only outside an async context.
    private static func turnRunLoop() {
        RunLoop.main.run(until: .now.addingTimeInterval(0.05))
    }

    /// Waits until what read measures has held still for half a second, the screen's motion done.
    static func waitUntilStill(_ read: () -> [CGFloat]) async {
        var last = read()
        var still = 0
        _ = await waitFor { () -> Bool? in
            let now = read()
            still = now == last ? still + 1 : 0
            last = now
            return still >= 10 ? true : nil
        }
    }

    /// The first list in the view's tree, depth first: the screen's own.
    static func findList(in view: UIView) -> UICollectionView? {
        if let list = view as? UICollectionView { return list }
        return view.subviews.lazy.compactMap { findList(in: $0) }.first
    }

    /// The rows the list holds: none until its first section arrives.
    static func countRows(in list: UICollectionView) -> Int {
        list.numberOfSections == 0 ? 0 : list.numberOfItems(inSection: 0)
    }
}
