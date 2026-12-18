import SwiftUI
import UIKit

/// AuditedScreen is a feature screen's preview shown alone for the accessibility audit, with an AuditStrip that moves
/// the screen's page to an exact stop: each drag's length below the last stop, never past the page's end. The page is
/// the screen's own scroll view, which the catalogue cannot bind as BoardPage binds its own, so the strip sets it
/// through UIKit. A stop holds across the audit's passes, though the screen's scroll view goes back to its top each
/// time the audit tries another text size: each drag sets the page from the stop, not from where it is.
struct AuditedScreen: View {
    let screen: AnyView
    /// How far below its top the page stops, in whole points.
    @State private var target: CGFloat = 0

    var body: some View {
        screen.overlay(alignment: .leading) {
            AuditStrip { distance in
                // Whole points: a synthesized drag's length can differ by a fraction of a point between runs.
                target = Self.movePage(to: (target + distance).rounded())
            }
        }
    }

    /// Sets the page, the scroll view that spans the screen, to target points below its top, or to its end when that
    /// comes first. Returns where it stopped, below its top; 0 when the screen has no page.
    private static func movePage(to target: CGFloat) -> CGFloat {
        guard let page = findPage() else {
            return 0
        }
        let top = -page.adjustedContentInset.top
        let end = max(top, page.contentSize.height + page.adjustedContentInset.bottom - page.bounds.height)
        let stop = min(top + target, end)
        page.setContentOffset(CGPoint(x: page.contentOffset.x, y: stop), animated: false)
        return stop - top
    }

    /// The scroll view that spans the key window, the screen's page, as the audit finds it: a list inside the screen,
    /// as an open reply sheet's options, is part of what the screen shows, and a text view scrolls too, but is a field.
    private static func findPage() -> UIScrollView? {
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
        guard let window = windows.first(where: \.isKeyWindow) else {
            return nil
        }
        var unread: [UIView] = [window]
        while let view = unread.popLast() {
            unread += view.subviews
            guard let scroll = view as? UIScrollView, !(scroll is UITextView), !scroll.isHidden else {
                continue
            }
            if scroll.convert(scroll.bounds, to: window) == window.bounds {
                return scroll
            }
        }
        return nil
    }
}
