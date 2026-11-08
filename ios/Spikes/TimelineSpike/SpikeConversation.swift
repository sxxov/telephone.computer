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
/// the design system's reply sheet and composer, which the keyboard raises. The sheet's toggle is the spike's own; the
/// app opens the sheet from a suggestion.
struct SpikeConversation: View {
    let setup: Setup
    @State private var model: TimelineModel
    @State private var draft = ""
    @State private var ask = ""
    /// The row the reply sheet answers, while it is open: the newest from someone else when it opened.
    @State private var replying: TimelineRow?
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
        case .collection: CollectionTimeline(rows: model.rows, cell: bubble)
        case .stack: StackTimeline(rows: model.rows, places: setup.places, cell: bubble)
        }
    }

    /// Each row is the design system's Bubble, alone: runs of one sender's messages come from the core (V2-58), and
    /// would be passed here as the bubble's run.
    private func bubble(_ row: TimelineRow) -> Bubble {
        Bubble(row, time: Self.time(row))
    }

    private static func time(_ row: TimelineRow) -> String {
        row.sentAt.formatted(date: .omitted, time: .shortened)
    }

    private static let options: [ReplySheet.Option] = [
        .init("Sounds good, see you there", source: "From 2 memories · Family"),
        .init("On my way", source: "From 1 memory · Family"),
        .init("Can I call you later?", source: "From 3 memories · Family"),
    ]

    private var bottom: some View {
        VStack(spacing: Tokens.Space.x2) {
            if let replying {
                ReplySheet(
                    message: replying, time: Self.time(replying), options: Self.options, ask: $ask,
                    onPick: { draft = $0.text }, onCollapse: toggleSheet)
            }
            HStack(spacing: 0) {
                Button("Suggestions", systemImage: "sparkles", action: toggleSheet)
                    .labelStyle(.iconOnly)
                    .padding(.leading, Tokens.Space.x3)
                    .accessibilityIdentifier("suggestions")
                Composer(text: $draft, focus: $typing, onAttach: {}, onSend: { draft = "" })
            }
        }
        .padding(.bottom, Tokens.Space.x2)
    }

    private var readout: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("\(model.rows.count) rows · \(setup.meter?.summary ?? "no meter")")
                .accessibilityIdentifier("meter")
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
        .onAppear {
            setup.pacer.start()
            setup.sampler?.start()
        }
    }

    private func toggleSheet() {
        changeInset(replying == nil ? "sheet-open" : "sheet-close")
        let next = replying == nil ? (model.rows.last(where: { !$0.fromMe }) ?? model.rows.last) : nil
        withAnimation(.spring(Tokens.Motion.spatialDefault)) { replying = next }
    }

    /// Holds the stream back while the viewport changes, so the meter judges the change alone.
    private func changeInset(_ kind: String) {
        setup.gate.hold(for: .milliseconds(1500))
        setup.meter?.willChangeInset(kind)
    }
}
