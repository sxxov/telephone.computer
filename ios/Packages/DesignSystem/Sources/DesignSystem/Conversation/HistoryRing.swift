import CoreClient
import SwiftUI

/// HistoryRing shows how much of a chat's history is on the phone (HI-5, C155), top-right in the conversation's bar,
/// left of search. Its three arms count this chat's messages: a faded arm for all the chat knows of, a filled arm for
/// what is loaded, and a dashed arm after it for what is found and still loading. The ring is always a closed circle
/// over that known total (the owner's ruling), so a full ring says "everything the chat knows of is here", never
/// "nothing older exists": whether the phone holds older messages is the history drawer's sentence and the screen
/// reader's value. The core gives the numbers, and the ring only draws them. It is an icon on its own (R-11), so it
/// grows with the text; the bar's button around it opens the history drawer.
public struct HistoryRing: View {
    private let history: ChatHistory
    @ScaledMetric(relativeTo: Tokens.TextStyle.body) private var diameter = Tokens.Size.iconStandalone
    @ScaledMetric(relativeTo: Tokens.TextStyle.body) private var arm = Tokens.Size.ringArm

    public init(_ history: ChatHistory) {
        self.history = history
    }

    public var body: some View {
        let shares = RingShares(history)
        return ZStack {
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
        .accessibilityValue(Self.describe(history))
    }

    /// The ring's words for a screen reader: what is loaded of what the chat knows, and whether the phone has older
    /// messages, which the ring's closed shape does not say.
    static func describe(_ history: ChatHistory) -> String {
        guard history.total > 0 else { return "No messages" }
        let counts = "\(history.loaded.formatted()) of \(history.total.formatted())"
        let messages = history.total == 1 ? "message" : "messages"
        let older = history.totalEstimated ? "your phone has older ones" : "your phone has no older ones"
        return "\(counts) \(messages) loaded, \(older)"
    }
}

/// The ring's filled and dashed arms as shares of a whole turn, which are their shares of total. A chat with no
/// history has none. The core keeps loaded and loading within total.
struct RingShares {
    let loaded: CGFloat
    let loading: CGFloat

    init(_ history: ChatHistory) {
        guard history.total > 0 else {
            loaded = 0
            loading = 0
            return
        }
        loaded = CGFloat(history.loaded) / CGFloat(history.total)
        loading = CGFloat(history.loading) / CGFloat(history.total)
    }
}

#if DEBUG
    struct HistoryRingBoard: BoardSource {
        var board: Board {
            Board(page: .conversation) {
                Sample("No history; buffer draining; drained, more on the phone") {
                    HStack(spacing: Tokens.Layout.item) {
                        ring(total: 0, loaded: 0, loading: 0, estimated: false)
                        ring(total: 2000, loaded: 1200, loading: 800, estimated: true)
                        ring(total: 2000, loaded: 2000, loading: 0, estimated: true)
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
                Sample("Full sync finding more; complete") {
                    HStack(spacing: Tokens.Layout.item) {
                        ring(total: 3000, loaded: 1200, loading: 1800, estimated: true, sync: .full)
                        ring(total: 5000, loaded: 5000, loading: 0, estimated: false)
                    }
                    .padding(.horizontal, Tokens.Layout.screenMarginList)
                }
            }
        }

        private func ring(
            total: UInt64, loaded: UInt64, loading: UInt64, estimated: Bool, sync: HistorySync = .default
        ) -> some View {
            Button {
            } label: {
                HistoryRing(
                    ChatHistory(
                        total: total, loaded: loaded, loading: loading, totalEstimated: estimated, sync: sync))
            }
            .buttonStyle(.glass)
            .buttonBorderShape(.circle)
            .standaloneIconButton()
        }
    }

    #Preview("HistoryRing") { HistoryRingBoard() }
#endif
