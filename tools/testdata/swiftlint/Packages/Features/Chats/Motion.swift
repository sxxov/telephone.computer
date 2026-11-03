import SwiftUI

// Motion of a feature's own, at each mark. A comment may still say withAnimation or .transition.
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
}
