import SwiftUI

/// The message field's shape (R-11): a capsule's corner at one line, half the standalone hit, kept as the field grows.
/// The composer's field and the reply strip draw it.
@propertyWrapper
struct FieldShape: DynamicProperty {
    @StandaloneHit private var hit

    var wrappedValue: RoundedRectangle {
        RoundedRectangle(cornerRadius: hit / 2)
    }
}
