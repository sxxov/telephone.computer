import SwiftUI

/// A monogram's face: its initials, or a symbol when it has none, at a share of the avatar (`Share.monogram`), since
/// the avatar does not grow with the text. The initials are drawn, not laid out as text: a row that combines its
/// children into one element, or sets them visible, takes a hidden child's text back in, and initials of a fixed size
/// are text that ignores Dynamic Type.
struct Monogram: View {
    let text: String
    let symbol: String
    let size: CGFloat

    var body: some View {
        Group {
            if text.isEmpty {
                Image(systemName: symbol)
                    .font(.system(size: size * Tokens.Share.monogramSymbol, weight: .semibold))
            } else {
                Canvas { context, area in
                    let font = Font.system(size: size * Tokens.Share.monogramInitials, weight: .semibold)
                    context.draw(Text(text).font(font), at: CGPoint(x: area.width / 2, y: area.height / 2))
                }
            }
        }
        .frame(width: size, height: size)
    }
}
