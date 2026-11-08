import SwiftUI
import UIKit

// DesignSystem's Motion folder owns the app's motion: no finding here.
struct Switch<Content: View>: View {
    let shown: Bool
    @ViewBuilder let content: Content

    var body: some View {
        ZStack {
            if shown {
                content.transition(.opacity)
            }
        }
        .animation(.smooth, value: shown)
    }

    static func change(_ body: () -> Void) {
        withAnimation(.smooth, body)
    }

    static func glide(_ view: UIScrollView, to offset: CGFloat) {
        UIView.animate(springDuration: 0.5, bounce: 0) { view.contentOffset.y = offset }
    }
}
