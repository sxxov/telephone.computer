import SwiftUI
import UIKit

extension View {
    /// popOnlyFromTheEdge, applied to a NavigationStack, makes the far-left edge swipe the only drag that goes back on
    /// it (CH-5, C151). iOS 26 also pops on a left-to-right drag from anywhere in the content, which would take the
    /// conversation's reply drag and any screen's own horizontal gesture. SwiftUI has no modifier for that gesture, so
    /// the stack's UINavigationController is reached once, here, and its content-pop recognizer is turned off; the
    /// edge swipe and the back button are left as the system has them.
    public func popOnlyFromTheEdge() -> some View {
        background(ContentPopSwitch())
    }
}

private struct ContentPopSwitch: UIViewRepresentable {
    func makeUIView(context: Context) -> ContentPopSwitchView {
        ContentPopSwitchView()
    }

    func updateUIView(_ view: ContentPopSwitchView, context: Context) {}
}

/// ContentPopSwitchView finds the stack's controller among the children of the controller that hosts it. That one
/// is a child only once the stack is built, so a layout that finds none looks again on the next turn.
final class ContentPopSwitchView: UIView {
    override func layoutSubviews() {
        super.layoutSubviews()
        if !turnOffContentPop() {
            DispatchQueue.main.async { [weak self] in _ = self?.turnOffContentPop() }
        }
    }

    private func turnOffContentPop() -> Bool {
        guard let host = findHostingController(), let navigation = findNavigationController(in: host) else {
            return false
        }
        navigation.interactiveContentPopGestureRecognizer?.isEnabled = false
        return true
    }

    private func findHostingController() -> UIViewController? {
        var responder: UIResponder? = self
        while let current = responder {
            if let controller = current as? UIViewController { return controller }
            responder = current.next
        }
        return nil
    }

    private func findNavigationController(in controller: UIViewController) -> UINavigationController? {
        if let navigation = controller as? UINavigationController { return navigation }
        for child in controller.children {
            if let navigation = findNavigationController(in: child) { return navigation }
        }
        return nil
    }
}
