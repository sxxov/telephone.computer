import SwiftUI
import UIKit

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
