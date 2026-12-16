import SwiftUI

/// PairingCode is a code the person types into another app, as the network gave it (WhatsApp's XXXX-XXXX): large, each
/// character the same width so a misread one stands out, on one line that shrinks before it wraps, and read aloud a
/// character at a time. It is a secret, so it is not selectable: the system's own Copy would put it on every device's
/// pasteboard, and the caller's copy action keeps it on this phone.
public struct PairingCode: View {
    private let code: String

    public init(_ code: String) {
        self.code = code
    }

    public var body: some View {
        Text(code)
            .font(Tokens.Typography.screenTitle)
            .monospaced()
            .foregroundStyle(.textPrimary)
            .lineLimit(1)
            .minimumScaleFactor(0.5)
            .frame(maxWidth: .infinity)
            .padding(.vertical, Tokens.Space.x4)
            .background(.surfaceScreenRaised, in: .rect(cornerRadius: Tokens.Radius.card))
            .accessibilityLabel(code.filter { $0.isLetter || $0.isNumber }.map(String.init).joined(separator: " "))
    }
}

#if DEBUG
    struct PairingCodeBoard: BoardSource {
        var board: Board {
            Board(page: .screen) {
                Sample("WhatsApp's pairing code") {
                    PairingCode("K7Q2-9XMB")
                        .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
            }
        }
    }

    #Preview("PairingCode") { PairingCodeBoard() }
#endif
