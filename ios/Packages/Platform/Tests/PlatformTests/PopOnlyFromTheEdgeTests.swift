import Observation
import Platform
import SwiftUI
import Testing
import UIKit

/// The stack's gestures, read from a real window: the Simulator draws SwiftUI's NavigationStack over UIKit's
/// UINavigationController only inside one.
@MainActor
struct PopOnlyFromTheEdgeTests {
    @Observable
    fileprivate final class Path {
        var screens: [Int]

        init(screens: [Int] = []) {
            self.screens = screens
        }
    }

    private struct PopRule: ViewModifier {
        let applied: Bool

        @ViewBuilder
        func body(content: Content) -> some View {
            if applied {
                content.popOnlyFromTheEdge()
            } else {
                content
            }
        }
    }

    private struct Stack: View {
        @Bindable var path: Path
        let applied: Bool

        var body: some View {
            NavigationStack(path: $path.screens) {
                Color.clear.navigationDestination(for: Int.self) { _ in Color.red }
            }
            .modifier(PopRule(applied: applied))
        }
    }

    private struct Shown {
        let window: UIWindow
        let navigation: UINavigationController
    }

    @Test func theContentSwipeStaysOffWhileScreensAreAddedAndTheEdgeSwipeStaysOn() async throws {
        let path = Path()
        let shown = try await show(path: path, applied: true)
        let content = try #require(shown.navigation.interactiveContentPopGestureRecognizer)
        let edge = try #require(shown.navigation.interactivePopGestureRecognizer)
        #expect(!content.isEnabled)

        var unanimated = Transaction()
        unanimated.disablesAnimations = true
        withTransaction(unanimated) { path.screens.append(1) }
        try await settle { shown.navigation.viewControllers.count == 2 }

        #expect(shown.navigation.viewControllers.count == 2)
        #expect(!content.isEnabled)
        #expect(edge.isEnabled)
    }

    @Test func aStackBornWithAScreenPushedHasTheContentSwipeOffToo() async throws {
        let shown = try await show(path: Path(screens: [1]), applied: true)

        let content = try #require(shown.navigation.interactiveContentPopGestureRecognizer)
        #expect(!content.isEnabled)
        #expect(try #require(shown.navigation.interactivePopGestureRecognizer).isEnabled)
    }

    @Test func withoutTheModifierTheSystemsContentSwipeIsOn() async throws {
        let shown = try await show(path: Path(), applied: false)

        let content = try #require(shown.navigation.interactiveContentPopGestureRecognizer)
        #expect(content.isEnabled)
    }

    private func show(path: Path, applied: Bool) async throws -> Shown {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = UIHostingController(rootView: Stack(path: path, applied: applied))
        window.makeKeyAndVisible()
        var navigation: UINavigationController?
        try await settle {
            navigation = findNavigationController(in: window.rootViewController)
            return navigation != nil
        }
        // Held with the window: SwiftUI stops observing the path once the window it draws in is released.
        let found = try #require(navigation)
        try await Task.sleep(for: .milliseconds(300))
        return Shown(window: window, navigation: found)
    }

    private func settle(until done: () -> Bool) async throws {
        for _ in 0..<100 where !done() {
            try await Task.sleep(for: .milliseconds(20))
        }
    }

    private func findNavigationController(in controller: UIViewController?) -> UINavigationController? {
        guard let controller else { return nil }
        if let navigation = controller as? UINavigationController { return navigation }
        for child in controller.children {
            if let navigation = findNavigationController(in: child) { return navigation }
        }
        return nil
    }
}
