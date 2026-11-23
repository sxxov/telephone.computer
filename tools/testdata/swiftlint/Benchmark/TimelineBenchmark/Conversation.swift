import SwiftUI

// The benchmark measures the app under the app's own motion, so its own animation is reported, at each mark.
struct Conversation: View {
    @State private var open = false

    var body: some View {
        Button("Suggestions") {
            withAnimation(.smooth) { // want "never its own animation"
                open.toggle()
            }
        }
        .animation(.smooth, value: open) // want "never its own animation"
    }
}
