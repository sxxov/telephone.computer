import CoreClient
import SwiftUI

/// BubbleSkeleton stands for a message still arriving, such as an older page the source is still sending (C146): an
/// alone bubble of its side's colour, with its words and time as skeleton shapes at a typical message's size.
public struct BubbleSkeleton: View {
    private let mine: Bool
    private let lines: Int

    /// lines is how many lines of words it stands for: one or two.
    public init(mine: Bool, lines: Int = 1) {
        self.mine = mine
        self.lines = lines
    }

    public var body: some View {
        Bubble(.makeSample(lines > 1 ? Self.long : Self.short, fromMe: mine), time: "00:00")
            .skeleton(true)
    }

    private static let short = "A message of a few words"
    private static let long = "A message long enough to take a second line in the bubble"
}

#if DEBUG
    struct BubbleSkeletonBoard: BoardSource {
        var board: Board {
            Board(page: .conversation) {
                Sample("Messages still arriving: theirs and the person's own, one and two lines") {
                    VStack(spacing: 0) {
                        BubbleSkeleton(mine: false)
                        BubbleSkeleton(mine: false, lines: 2)
                        BubbleSkeleton(mine: true)
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
            }
        }
    }

    #Preview("BubbleSkeleton") { BubbleSkeletonBoard() }
#endif
