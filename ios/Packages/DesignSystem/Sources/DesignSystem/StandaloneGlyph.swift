import SwiftUI

/// The standalone icon's glyph (R-11): an SF Symbol at the bar's and the icon button's size, which grows with the
/// text, so one size serves every icon on its own.
struct StandaloneGlyph: View {
    let symbol: String

    var body: some View {
        Image(systemName: symbol)
            .font(Tokens.Typography.body)
            .imageScale(.large)
    }
}
