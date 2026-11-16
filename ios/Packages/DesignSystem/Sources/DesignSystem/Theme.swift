import SwiftUI
import UIKit

extension View {
    /// The root of every screen and preview (RFC 6.5): the system's components take the app's colour where they pick
    /// one, the near-black or near-white accent (C135), and everything else keeps the platform's look.
    public func telephoneTheme() -> some View {
        tint(.accentFill)
    }
}

extension View {
    /// A filled button's label: the ink its fill pairs with (textOnAccent on the accent), or the disabled ink. The
    /// system's own label is white on every tint, which vanishes on the near-white accent in dark.
    func labelInk(_ ink: Color) -> some View {
        modifier(LabelInk(ink: ink))
    }
}

private struct LabelInk: ViewModifier {
    let ink: Color
    @Environment(\.isEnabled) private var isEnabled

    func body(content: Content) -> some View {
        content.foregroundStyle(isEnabled ? ink : .textDisabled)
    }
}

extension View {
    /// A standalone icon button (R-11): its glyph and its hit area grow with the text up to the largest standard size,
    /// as the system's bar buttons do, and past it a long press shows it in the large content viewer, so the words
    /// beside it keep their room at the accessibility sizes.
    func standaloneIconButton() -> some View {
        dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            .accessibilityShowsLargeContentViewer()
    }
}

/// The side of a standalone icon button and the least height of a control beside one (R-11): the hit size, grown
/// with the text up to the largest standard size and no further, as the button's glyph is.
@propertyWrapper
struct StandaloneHit: DynamicProperty {
    @ScaledMetric(relativeTo: Tokens.TextStyle.body) private var scaled = Tokens.Size.hit
    @Environment(\.dynamicTypeSize) private var textSize

    var wrappedValue: CGFloat {
        textSize > .xxxLarge ? Self.largest : scaled
    }

    private static let largest = UIFontMetrics(forTextStyle: Tokens.UIKitTextStyle.body).scaledValue(
        for: Tokens.Size.hit, compatibleWith: UITraitCollection(preferredContentSizeCategory: .extraExtraExtraLarge))
}

/// The message field's shape (R-11): a capsule's corner at one line, half the standalone hit, kept as the field grows.
/// The composer's field and the reply strip draw it.
@propertyWrapper
struct FieldShape: DynamicProperty {
    @StandaloneHit private var hit

    var wrappedValue: RoundedRectangle {
        RoundedRectangle(cornerRadius: hit / 2)
    }
}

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
