import SwiftUI

/// SpaceTile is a Space's icon: its initial on the Space's own colour (C135), fill and ink, or on the monogram grey
/// until it has one, at an avatar's size. It is decoration: the name beside it says which Space.
public struct SpaceTile: View {
    private let initial: String
    private let fill: Color
    private let ink: Color
    private let size: Avatar.Size

    public init(
        initial: String, fill: Color = .contentAvatarFill, ink: Color = .contentAvatarInitials, size: Avatar.Size
    ) {
        self.initial = initial
        self.fill = fill
        self.ink = ink
        self.size = size
    }

    public var body: some View {
        Monogram(text: initial, symbol: "square.stack.fill", size: size.points)
            .foregroundStyle(ink)
            .background(fill)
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
                        SpaceTile(initial: "F", fill: .contentSpaceBlueFill, ink: .contentSpaceBlueInk, size: .list)
                        SpaceTile(
                            initial: "O", fill: .contentSpaceOrangeFill, ink: .contentSpaceOrangeInk, size: .list)
                        SpaceTile(initial: "G", fill: .contentSpaceGreenFill, ink: .contentSpaceGreenInk, size: .list)
                        SpaceTile(
                            initial: "S", fill: .contentSpacePurpleFill, ink: .contentSpacePurpleInk, size: .list)
                        SpaceTile(initial: "P", fill: .contentSpacePinkFill, ink: .contentSpacePinkInk, size: .list)
                        SpaceTile(initial: "T", fill: .contentSpaceTealFill, ink: .contentSpaceTealInk, size: .list)
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
                Sample("No colour yet, and the header size") {
                    HStack(spacing: Tokens.Layout.item) {
                        SpaceTile(initial: "B", size: .list)
                        SpaceTile(
                            initial: "F", fill: .contentSpaceGreenFill, ink: .contentSpaceGreenInk, size: .header)
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
            }
        }
    }

    #Preview("SpaceTile") { SpaceTileBoard() }
#endif
