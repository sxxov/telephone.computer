import DesignSystem
import SwiftUI

// What a feature module may write: no finding here.
struct Allowed: View {
    let rows: [String]
    let mode: ContentMode = .fill

    var body: some View {
        VStack(spacing: 0) {
            ForEach(rows, id: \.self) { row in
                Text(row)
                    .font(Tokens.Typography.body)
                    .foregroundStyle(.textSecondary)
                    .tint(.accentFill)
                    .monospacedDigit()
                    .padding()
                    .padding(.horizontal, Tokens.Space.x4)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(.surfaceScreenBase)
                    .background(.clear)
                    .background { Rectangle().fill(.surfaceScreenInset) }
                    .clipShape(.rect(cornerRadius: Tokens.Radius.field))
            }
            Image(systemName: "photo")
                .resizable()
                .aspectRatio(contentMode: mode)
            Spacer(minLength: 0)
            // A comment may say Color.red, .secondary, .font(.body), .padding(16) or #if os(iOS).
            Text("Color(red: 1, green: 0, blue: 0), .system(size: 17), .secondary, .font(.body), UIDevice")
        }
    }
}
