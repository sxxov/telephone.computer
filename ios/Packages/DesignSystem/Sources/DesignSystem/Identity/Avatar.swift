import SwiftUI

/// Avatar is a person's or a chat's picture in a circle, or, with no picture, their initials on the one monogram grey
/// everyone shares (C135). It keeps its size at every text size, as the system's avatars do, and is decoration: the
/// name beside it says who it is. Where the core gives no initials (a name with no letters, a phone number), it shows a
/// person symbol.
public struct Avatar: View {
    /// Where the avatar is, which decides its size.
    public enum Size: Sendable {
        /// Leading a chat row.
        case chatRow
        /// Leading a plain list row: a contact, a member.
        case list
        /// In a bar: the person's own, beside the Chats title.
        case bar
        /// Heading a profile.
        case header

        var points: CGFloat {
            switch self {
            case .chatRow: Tokens.Size.avatarChatRow
            case .list: Tokens.Size.avatarList
            case .bar: Tokens.Size.avatarBar
            case .header: Tokens.Size.avatarHeader
            }
        }
    }

    private let initials: String
    private let image: Image?
    private let size: Size

    /// initials are the core's, which show when there is no image.
    public init(initials: String, image: Image? = nil, size: Size) {
        self.initials = initials
        self.image = image
        self.size = size
    }

    public var body: some View {
        Monogram(text: initials, symbol: "person.fill", size: size.points)
            .foregroundStyle(.contentAvatarInitials)
            .background(.contentAvatarFill)
            .overlay {
                if let image {
                    image.resizable().scaledToFill()
                }
            }
            .clipShape(.circle)
            .accessibilityHidden(true)
    }
}

/// A monogram's face: its initials, or a symbol when it has none, at a share of the avatar (`Share.monogram`), since
/// the avatar does not grow with the text. The initials are drawn, not laid out as text: a row that combines its
/// children into one element, or sets them visible, takes a hidden child's text back in, and initials of a fixed size
/// are text that ignores Dynamic Type.
struct Monogram: View {
    let text: String
    let symbol: String
    let size: CGFloat

    var body: some View {
        Group {
            if text.isEmpty {
                Image(systemName: symbol)
                    .font(.system(size: size * Tokens.Share.monogramSymbol, weight: .semibold))
            } else {
                Canvas { context, area in
                    let font = Font.system(size: size * Tokens.Share.monogramInitials, weight: .semibold)
                    context.draw(Text(text).font(font), at: CGPoint(x: area.width / 2, y: area.height / 2))
                }
            }
        }
        .frame(width: size, height: size)
    }
}

#if DEBUG
    struct AvatarBoard: BoardSource {
        var board: Board {
            Board(page: .screen) {
                Sample("Initials, at each size: chat row, list, bar, header") {
                    HStack(spacing: Tokens.Layout.item) {
                        Avatar(initials: "AR", size: .chatRow)
                        Avatar(initials: "WJ", size: .list)
                        Avatar(initials: "D", size: .bar)
                        Avatar(initials: "NI", size: .header)
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
                Sample("No initials: a name with no letters, such as a phone number") {
                    Avatar(initials: "", size: .chatRow)
                        .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
                Sample("A picture") {
                    Avatar(initials: "F", image: Self.picture, size: .chatRow)
                        .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
            }
        }
    }

    extension AvatarBoard {
        /// A stand-in photo, drawn from the Space colours, so the board ships no picture.
        static var picture: Image {
            let photo = LinearGradient(
                colors: [.contentSpaceOrangeFill, .contentSpacePinkFill, .contentSpacePurpleFill],
                startPoint: .topLeading, endPoint: .bottomTrailing
            )
            .frame(width: Tokens.Size.avatarHeader, height: Tokens.Size.avatarHeader)
            let renderer = ImageRenderer(content: photo)
            renderer.scale = 3
            return renderer.uiImage.map { Image(uiImage: $0) } ?? Image(systemName: "photo")
        }
    }

    #Preview("Avatar") { AvatarBoard() }
#endif
