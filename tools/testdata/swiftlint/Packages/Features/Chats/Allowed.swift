import SwiftUI

// What a feature module may write: no finding here.
struct Allowed: View {
    let rows: [String]

    var body: some View {
        VStack(spacing: 0) {
            ForEach(rows, id: \.self) { row in
                Text(row)
                    .foregroundStyle(.secondary)
                    .tint(.accentColor)
                    .fontWeight(.black)
                    .font(.body)
                    .padding()
                    .padding(.horizontal)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(.background)
                    .background(Color.clear)
            }
            Spacer(minLength: 0)
            // A comment may say Color.red, .padding(16) or #if os(iOS).
            Text("Color(red: 1, green: 0, blue: 0), .system(size: 17), UIDevice")
        }
    }
}
