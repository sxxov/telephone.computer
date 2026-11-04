import SwiftUI

// DesignSystem owns the values, the system styles and the motion the feature modules may not write: no finding here.
enum Palette {
    static let accent = Color(red: 0, green: 0.48, blue: 1)
    static let gap: CGFloat = 8

    static func card() -> some View {
        RoundedRectangle(cornerRadius: 12)
            .fill(Color.gray)
            .padding(16)
            .font(.system(size: 17))
            .foregroundStyle(.secondary)
            .fontWeight(.semibold)
    }

    static func change(_ body: () -> Void) {
        withAnimation(.smooth, body)
    }
}
