import SwiftUI
import UIKit

// Every system style ios/.swiftlint.yml bans in a feature module, each at its mark: a token stands in its place.
struct SemanticStyles: View {
    let flag: Bool

    var body: some View {
        VStack {
            Text("a")
                .foregroundStyle(.secondary) // want "semantic system colour"
                .foregroundStyle(.tint) // want "semantic system colour"
                .tint(.accentColor) // want "semantic system colour"
                .background(.background) // want "semantic system colour"
                .overlay(.separator) // want "semantic system colour"
            Text("b")
                .background(.fill.tertiary) // want "semantic system colour"
                .background(.ultraThinMaterial) // want "semantic system colour"
                .backgroundStyle(.bar) // want "semantic system colour"
                .listRowBackground(Rectangle().fill(.quaternary)) // want "semantic system colour"
            Text("c")
                .font(.body) // want "system text style"
                .font(flag ? .headline : .caption2) // want "system text style"
                .font(.system(.title3, design: .rounded)) // want "system text style"
                .fontWeight(.black) // want "system text style"
                .bold() // want "system text style"
                .fontDesign(.serif) // want "system text style"
                .fontWidth(.condensed) // want "system text style"
                .monospaced() // want "system text style"
        }
    }

    // UIKit's semantic colours and text styles, with no type named.
    func paint(_ label: UILabel) {
        label.textColor = .secondaryLabel // want "semantic system colour"
        label.backgroundColor = .secondarySystemGroupedBackground // want "semantic system colour"
        label.highlightedTextColor = .tintColor // want "semantic system colour"
        label.font = .preferredFont(forTextStyle: .body) // want "system text style"
    }
}

// The styles by their types' names.
struct NamedStyles {
    let level = HierarchicalShapeStyle.secondary // want "semantic system colour"
    let page = BackgroundStyle() // want "semantic system colour"
    let blur = Material.thin // want "semantic system colour"
}
