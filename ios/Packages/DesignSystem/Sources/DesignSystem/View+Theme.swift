import SwiftUI

extension View {
    /// The root of every screen and preview (RFC 6.5): the system's components take the app's colour where they pick
    /// one, the near-black or near-white accent (C135), and everything else keeps the platform's look.
    public func telephoneTheme() -> some View {
        tint(.accentFill)
    }
}
