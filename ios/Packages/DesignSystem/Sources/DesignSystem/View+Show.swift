import SwiftUI

extension View {
    /// Draws the view when `shown`, and otherwise keeps its room, unseen and unspoken: views laid in one place, one of
    /// them shown, leave the place as tall as the tallest, so nothing around it moves when the one shown changes.
    @ViewBuilder
    public func show(when shown: Bool) -> some View {
        if shown {
            self
        } else {
            hidden()
        }
    }
}
