import SwiftUI

/// HistoryRing shows how much of a chat's history is on the phone (HI-5, C155), top-right in the conversation's bar,
/// left of search. Its three arms count this chat's messages: a faded arm for all the source can load, a filled arm for
/// what is loaded, and a dashed arm after it for what is found and still loading. The core gives the three numbers,
/// and the ring only draws them. It is an icon on its own (R-11), so it grows with the text; the bar's button around it
/// opens the history drawer.
public struct HistoryRing: View {
    private let total: Int
    private let loaded: Int
    private let loading: Int
    @ScaledMetric(relativeTo: Tokens.TextStyle.body) private var diameter = Tokens.Size.iconStandalone
    @ScaledMetric(relativeTo: Tokens.TextStyle.body) private var arm = Tokens.Size.ringArm

    /// total is every message of the chat the source can load; loaded what is on the phone; loading what is found
    /// and on its way.
    public init(total: Int, loaded: Int, loading: Int) {
        self.total = total
        self.loaded = loaded
        self.loading = loading
    }

    public var body: some View {
        let shares = RingShares(total: total, loaded: loaded, loading: loading)
        ZStack {
            Circle()
                .stroke(.textTertiary, lineWidth: arm)
            Circle()
                .trim(from: shares.loaded, to: shares.loaded + shares.loading)
                .stroke(.textSecondary, style: StrokeStyle(lineWidth: arm, dash: [arm, arm]))
            Circle()
                .trim(from: 0, to: shares.loaded)
                .stroke(.textPrimary, style: StrokeStyle(lineWidth: arm, lineCap: .round))
        }
        .rotationEffect(.degrees(-90))
        .padding(arm / 2)
        .frame(width: diameter, height: diameter)
        .accessibilityElement()
        .accessibilityLabel("History")
        .accessibilityValue("\(loaded) of \(total) messages on this phone")
    }
}

/// The ring's arms as shares of the whole, and none of a chat with no history. The core keeps loaded and loading within
/// total.
struct RingShares {
    let loaded: CGFloat
    let loading: CGFloat

    init(total: Int, loaded: Int, loading: Int) {
        guard total > 0 else {
            self.loaded = 0
            self.loading = 0
            return
        }
        self.loaded = CGFloat(loaded) / CGFloat(total)
        self.loading = CGFloat(loading) / CGFloat(total)
    }
}

#if DEBUG
    struct HistoryRingBoard: BoardSource {
        var board: Board {
            Board(page: .conversation) {
                Sample("In the bar's glass button: just linked; loading; part loaded; all loaded") {
                    HStack(spacing: Tokens.Layout.item) {
                        ring(total: 5000, loaded: 0, loading: 600)
                        ring(total: 5000, loaded: 1200, loading: 1800)
                        ring(total: 5000, loaded: 3600, loading: 0)
                        ring(total: 5000, loaded: 5000, loading: 0)
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
            }
        }

        private func ring(total: Int, loaded: Int, loading: Int) -> some View {
            Button {
            } label: {
                HistoryRing(total: total, loaded: loaded, loading: loading)
            }
            .buttonStyle(.glass)
            .buttonBorderShape(.circle)
            .standaloneIconButton()
        }
    }

    #Preview("HistoryRing") { HistoryRingBoard() }
#endif
