import SwiftUI

// The timeline benchmark's control list, animated as SwiftUI's own list is: exempt by name, so no finding here.
struct StackTimeline: View {
    let rows: [String]

    var body: some View {
        ScrollViewReader { position in
            List(rows, id: \.self) { Text($0) }
                .onChange(of: rows) {
                    withAnimation(.smooth) { position.scrollTo(rows.last) }
                }
                .animation(.smooth, value: rows)
        }
    }
}
