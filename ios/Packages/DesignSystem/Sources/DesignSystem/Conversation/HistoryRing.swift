import CoreClient
import SwiftUI

/// HistoryRing shows how much of a chat's history is on the phone (HI-5, C155), top-right in the conversation's bar,
/// left of search. Its three arms count this chat's messages: a faded arm for all the source has shown, a filled arm
/// for what is loaded, and a dashed arm after it for what is found and still loading. While the source may hold more
/// than it has shown, which is always so for WhatsApp until the phone says it has no more, the ring is open: the arms
/// end short of a gap, and a closed ring says that nothing older is left. The core gives the numbers, and the ring only
/// draws them. It is an icon on its own (R-11), so it grows with the text; the bar's button around it opens the history
/// drawer.
public struct HistoryRing: View {
    private let history: ChatHistory
    @ScaledMetric(relativeTo: Tokens.TextStyle.body) private var diameter = Tokens.Size.iconStandalone
    @ScaledMetric(relativeTo: Tokens.TextStyle.body) private var arm = Tokens.Size.ringArm

    public init(_ history: ChatHistory) {
        self.history = history
    }

    public var body: some View {
        ContentSwitch(RingGap(history)) { gap in
            ring(gap)
        }
        .frame(width: diameter, height: diameter)
        .accessibilityElement()
        .accessibilityLabel("History")
        .accessibilityValue(RingGap.describe(history))
    }

    private func ring(_ gap: RingGap) -> some View {
        let shares = RingShares(history, gap: gap)
        return ZStack {
            Circle()
                .trim(from: 0, to: shares.span)
                .stroke(.textTertiary, lineWidth: arm)
            Circle()
                .trim(from: shares.loaded, to: shares.loaded + shares.loading)
                .stroke(.textSecondary, style: StrokeStyle(lineWidth: arm, dash: [arm, arm]))
            if gap == .asking {
                Circle()
                    .trim(from: shares.span, to: 1)
                    .stroke(.textSecondary, style: StrokeStyle(lineWidth: arm, dash: [arm, arm]))
            }
            Circle()
                .trim(from: 0, to: shares.loaded)
                .stroke(.textPrimary, style: StrokeStyle(lineWidth: arm, lineCap: .round))
        }
        .rotationEffect(.degrees(-90))
        .padding(arm / 2)
    }
}

/// What the ring's last stretch says: nothing older is left, the phone may hold more, or the chat is asking for it.
enum RingGap: Hashable {
    case closed
    case open
    case asking

    init(_ history: ChatHistory) {
        if !history.totalEstimated {
            self = .closed
        } else {
            self = history.sync == .full ? .asking : .open
        }
    }

    /// The ring's words for a screen reader, with the count on the phone.
    static func describe(_ history: ChatHistory) -> String {
        let count = history.loaded.formatted()
        let messages = history.loaded == 1 ? "\(count) message" : "\(count) messages"
        return history.totalEstimated
            ? "\(messages) on this phone, more on your phone" : "\(messages) on this phone, all your phone has"
    }
}

/// The ring's arms as shares of a turn: the faded arm's span, and the filled and dashed arms within it, which are
/// shares of total. A chat with no history has none. The core keeps loaded and loading within total.
struct RingShares {
    let span: CGFloat
    let loaded: CGFloat
    let loading: CGFloat

    init(_ history: ChatHistory, gap: RingGap) {
        span = gap == .closed ? 1 : 1 - Tokens.Share.ringOpenGap
        guard history.total > 0 else {
            loaded = 0
            loading = 0
            return
        }
        loaded = span * CGFloat(history.loaded) / CGFloat(history.total)
        loading = span * CGFloat(history.loading) / CGFloat(history.total)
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
                Sample("Asking for more (full sync); complete") {
                    HStack(spacing: Tokens.Layout.item) {
                        ring(total: 2000, loaded: 2000, loading: 0, estimated: true, sync: .full)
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
