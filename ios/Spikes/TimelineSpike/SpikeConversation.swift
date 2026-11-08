import CoreClient
import DesignSystem
import SwiftUI

/// TimelineModel holds the timeline as the stream gives it, telling the meter of each update before applying it.
@Observable
final class TimelineModel {
    private(set) var rows: [TimelineRow] = []
    /// The stream has ended, as the preload does once it has given every update.
    private(set) var ended = false
    private let setup: Setup

    init(setup: Setup) {
        self.setup = setup
    }

    /// Applies each update as it arrives; a preload shows the rows once the stream ends.
    func observe() async {
        var list: [TimelineRow] = []
        do {
            for try await update in setup.core.observeTimeline(ObserveTimelineRequest()) {
                setup.meter?.willApply(update, to: list)
                update.apply(to: &list)
                if !setup.preload { rows = list }
            }
        } catch {
            preconditionFailure("the fake stream failed to decode")
        }
        rows = list
        ended = true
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

    /// Each row is the design system's Bubble, alone: runs of one sender's messages come from the core (V2-58), and
    /// would be passed here as the bubble's run.
    private func bubble(_ row: TimelineRow) -> Bubble {
        Bubble(row, time: row.sentAt.formatted(date: .omitted, time: .shortened))
    }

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
            Text(model.ended ? "stream ended" : "streaming")
                .accessibilityIdentifier("stream")
            Text(setup.pacer.summary)
                .accessibilityIdentifier("pacer")
            if let meter = setup.meter, !meter.incidents.isEmpty {
                Text(meter.incidents.joined(separator: " | "))
                    .lineLimit(1)
                    .accessibilityIdentifier("incidents")
            }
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
