import SwiftUI

/// SpaceTile is a Space's icon: the first letter of its name on the Space's own colour (C135), or on the monogram grey
/// until it has one, at an avatar's size. It is decoration: the name beside it says which Space.
public struct SpaceTile: View {
    /// The colours a Space may take.
    public enum Tint: CaseIterable, Sendable {
        case blue, orange, green, purple, pink, teal

        var fill: Color {
            switch self {
            case .blue: .contentSpaceBlueFill
            case .orange: .contentSpaceOrangeFill
            case .green: .contentSpaceGreenFill
            case .purple: .contentSpacePurpleFill
            case .pink: .contentSpacePinkFill
            case .teal: .contentSpaceTealFill
            }
        }

        var ink: Color {
            switch self {
            case .blue: .contentSpaceBlueInk
            case .orange: .contentSpaceOrangeInk
            case .green: .contentSpaceGreenInk
            case .purple: .contentSpacePurpleInk
            case .pink: .contentSpacePinkInk
            case .teal: .contentSpaceTealInk
            }
        }
    }

    private let name: String
    private let tint: Tint?
    private let size: Avatar.Size

    public init(name: String, tint: Tint?, size: Avatar.Size) {
        self.name = name
        self.tint = tint
        self.size = size
    }

    public var body: some View {
        Monogram(text: String(Initials.of(name).prefix(1)), symbol: "square.stack.fill", size: size.points)
            .foregroundStyle(tint?.ink ?? .contentAvatarInitials)
            .background(tint?.fill ?? .contentAvatarFill)
            .clipShape(.circle)
            .accessibilityHidden(true)
    }
}

#if DEBUG
    struct SpaceTileBoard: BoardSource {
        var board: Board {
            Board(page: .screen) {
                Sample("Each colour, at the list size") {
                    HStack(spacing: Tokens.Layout.item) {
                        ForEach(Array(SpaceTile.Tint.allCases.enumerated()), id: \.offset) { index, tint in
                            SpaceTile(
                                name: ["Family", "Office", "Garden", "Studio", "Pals", "Team"][index], tint: tint,
                                size: .list)
                        }
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
                Sample("No colour yet, and the header size") {
                    HStack(spacing: Tokens.Layout.item) {
                        SpaceTile(name: "Book club", tint: nil, size: .list)
                        SpaceTile(name: "Family", tint: .green, size: .header)
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
            }
        }
    }

    #Preview("SpaceTile") { SpaceTileBoard() }
#endif
