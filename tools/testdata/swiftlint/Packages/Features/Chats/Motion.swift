import SwiftUI

// Ad-hoc animation in a feature module, at each mark. A comment may still say withAnimation.
struct Motion: View {
    @State private var open = false

    var body: some View {
        Button("Open") {
            withAnimation { // want "never withAnimation"
                open.toggle()
            }
            withAnimation(.smooth) { // want "never withAnimation"
                open.toggle()
            }
        }
    }
}
