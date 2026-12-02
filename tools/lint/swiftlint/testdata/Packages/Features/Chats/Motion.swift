import SwiftUI
import UIKit

// Motion of a feature's own, at each mark. A comment may still say withAnimation, .transition or UIView.animate.
struct Motion: View {
    @State private var open = false

    var body: some View {
        VStack {
            Button("Open") {
                withAnimation { // want "never its own animation"
                    open.toggle()
                }
                withAnimation(.smooth) { // want "never its own animation"
                    open.toggle()
                }
                withTransaction(Transaction(animation: .smooth)) { // want "never its own animation"
                    open.toggle()
                }
            }
            Text("a")
                .animation(.smooth, value: open) // want "never its own animation"
                .transition(.opacity) // want "never its own animation"
                .transaction { $0.disablesAnimations = true } // want "never its own animation"
                .phaseAnimator([false, true]) { view, _ in view } // want "never its own animation"
                .keyframeAnimator(initialValue: open) { view, _ in // want "never its own animation"
                    view
                } keyframes: { _ in }
            PhaseAnimator([false, true]) { _ in Text("b") } // want "never its own animation"
            KeyframeAnimator(initialValue: open) { _ in // want "never its own animation"
                Text("c")
            } keyframes: { _ in }
        }
    }

    // UIKit's and Core Animation's own motion, at each mark.
    func move(_ view: UIView, over duration: TimeInterval, to alpha: CGFloat) {
        UIView.animate(withDuration: duration) { view.alpha = alpha } // want "never its own animation"
        UIView.animate(springDuration: duration) { view.alpha = alpha } // want "never its own animation"
        let fade = UIViewPropertyAnimator(duration: duration, curve: .easeOut) // want "never its own animation"
        fade.startAnimation()
        view.layer.add(CABasicAnimation(keyPath: "opacity"), forKey: "fade") // want "never its own animation"
        view.layer.add(CASpringAnimation(keyPath: "position"), forKey: "move") // want "never its own animation"
        UIView.animateKeyframes(withDuration: duration, delay: 0) {} // want "never its own animation"
        view.layer.add(CAKeyframeAnimation(keyPath: "position"), forKey: "path") // want "never its own animation"
        view.layer.add(CATransition(), forKey: "swap") // want "never its own animation"
        view.layer.add(CAAnimationGroup(), forKey: "both") // want "never its own animation"
    }
}
