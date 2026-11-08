import CoreClient
import DesignSystem
import SwiftUI

/// TimelineModel holds the timeline as the stream gives it, telling the meter of each update before applying it.
@Observable
final class TimelineModel {
    private(set) var rows: [TimelineRow] = []
    private let setup: Setup

    init(setup: Setup) {
        self.setup = setup
    }

    /// Applies each update as it arrives; a preload shows the rows once the stream ends.
    func observe() async {
        var list: [TimelineRow] = []
        do {
            let request = ObserveTimelineRequest(chatKey: "spike", limit: 10_000)
            for try await update in setup.core.observeTimeline(request) {
                setup.meter?.willApply(update, to: list)
                update.apply(to: &list)
                if !setup.preload { rows = list }
            }
        } catch {
            preconditionFailure("the fake stream failed to decode")
        }
        rows = list
    }
}

/// SpikeConversation is a conversation as RFC 6.4 lays it out: the timeline, and under it one bottom inset holding
/// the reply sheet and the composer, which the keyboard raises.
struct SpikeConversation: View {
    let setup: Setup
    @State private var model: TimelineModel
    @State private var draft = ""
    @State private var sheet = false
    @FocusState private var typing: Bool

    init(setup: Setup) {
        self.setup = setup
        _model = State(initialValue: TimelineModel(setup: setup))
    }

    var body: some View {
        timeline
            .safeAreaInset(edge: .bottom, spacing: 0) { bottom }
            .background(Color.surfaceConversationCanvas)
            .overlay(alignment: .top) { readout }
            .task { await model.observe() }
            .onChange(of: typing) { _, typing in changeInset(typing ? "keyboard-up" : "keyboard-down") }
    }

    @ViewBuilder private var timeline: some View {
        switch setup.list {
        case .collection: CollectionTimeline(rows: model.rows, probe: setup.probe, cell: bubble)
        case .stack: StackTimeline(rows: model.rows, probe: setup.probe, cell: bubble)
        }
    }

    private func bubble(_ row: TimelineRow) -> SpikeBubble {
        SpikeBubble(
            text: row.text, sender: row.fromMe ? nil : row.senderName, mine: row.fromMe, time: row.sentAt,
            ticks: row.fromMe ? Self.ticks[row.status] ?? .none : .none)
    }

    private static let ticks: [MessageStatus: SpikeBubble.Ticks] = [
        .pending: .pending, .waitingNetwork: .pending, .sent: .sent, .delivered: .delivered, .read: .read,
        .failedRetryable: .failed, .failedPermanent: .failed, .unknown: .pending,
    ]

    private var bottom: some View {
        VStack(spacing: 0) {
            if sheet {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(["Sounds good, see you there", "On my way", "Can I call you later?"], id: \.self) {
                        Text($0).font(Tokens.Typography.body).padding(Tokens.Space.x3)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                .background(Color.surfaceConversationReply)
            }
            HStack(spacing: Tokens.Space.x2) {
                Button("Suggestions", systemImage: "sparkles") { toggleSheet() }
                    .labelStyle(.iconOnly)
                    .accessibilityIdentifier("suggestions")
                TextField("Message", text: $draft)
                    .focused($typing)
                    .submitLabel(.done)
                    .onSubmit { typing = false }
                    .padding(.horizontal, Tokens.Space.x3)
                    .padding(.vertical, Tokens.Space.x2)
                    .background(Color.surfaceConversationQuiet, in: Capsule())
                    .accessibilityIdentifier("composer")
                Button("Send", systemImage: "arrow.up.circle.fill") { draft = "" }
                    .labelStyle(.iconOnly)
                    .disabled(draft.isEmpty)
            }
            .padding(Tokens.Space.x2)
        }
        .background(Color.surfaceBarConversation)
    }

    private var readout: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("\(model.rows.count) rows · \(setup.meter?.summary ?? "no probe")")
                .accessibilityIdentifier("probe")
            Text(setup.pacer.summary)
                .accessibilityIdentifier("pacer")
        }
        .font(Tokens.Typography.micro)
        .foregroundStyle(.textSecondary)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.surfaceBarConversation)
        .onAppear { setup.pacer.start() }
    }

    private func toggleSheet() {
        changeInset(sheet ? "sheet-close" : "sheet-open")
        withAnimation(.spring(Tokens.Motion.spatialDefault)) { sheet.toggle() }
    }

    /// Holds the stream back while the viewport changes, so the meter judges the change alone.
    private func changeInset(_ kind: String) {
        setup.gate.hold(for: .milliseconds(1500))
        setup.meter?.willChangeInset(kind)
    }
}
