import SwiftUI

/// Avatar is a person's or a chat's picture in a circle, or, with no picture, their initials on the one monogram grey
/// everyone shares (C135). It keeps its size at every text size, as the system's avatars do, and is decoration: the
/// name beside it says who it is.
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

    private let name: String
    private let image: Image?
    private let size: Size

    /// name gives the initials when there is no image.
    public init(name: String, image: Image? = nil, size: Size) {
        self.name = name
        self.image = image
        self.size = size
    }

    public var body: some View {
        Monogram(text: Initials.of(name), symbol: "person.fill", size: size.points)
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

/// A monogram's face: its initials, or a symbol when the name has no letters (a phone number), at a fixed share of the
/// avatar, since the avatar does not grow with the text.
struct Monogram: View {
    let text: String
    let symbol: String
    let size: CGFloat

    /// The initials' size and the symbol's, as shares of the avatar's.
    private static let initialsShare: CGFloat = 0.4
    private static let symbolShare: CGFloat = 0.45

    var body: some View {
        Group {
            if text.isEmpty {
                Image(systemName: symbol)
                    .font(.system(size: size * Self.symbolShare, weight: .semibold))
            } else {
                Text(text)
                    .font(.system(size: size * Self.initialsShare, weight: .semibold))
            }
        }
        .frame(width: size, height: size)
    }
}

/// The initials a name gives: the first letter of its first two words that start with one, upper-cased.
enum Initials {
    static func of(_ name: String) -> String {
        let letters = name.split(separator: " ").compactMap { word in word.first(where: \.isLetter) }
        return String(letters.prefix(2)).uppercased()
    }
}

#if DEBUG
    struct AvatarBoard: BoardSource {
        var board: Board {
            Board(page: .screen) {
                Sample("Initials, at each size: chat row, list, bar, header") {
                    HStack(spacing: Tokens.Layout.item) {
                        Avatar(name: "Aisyah Rahman", size: .chatRow)
                        Avatar(name: "Wei Jie", size: .list)
                        Avatar(name: "Daniel", size: .bar)
                        Avatar(name: "Nur Iman", size: .header)
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
                Sample("No letters in the name: a phone number") {
                    Avatar(name: "+60 12-345 6789", size: .chatRow)
                        .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
                Sample("A picture") {
                    Avatar(name: "Family", image: Self.picture, size: .chatRow)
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
