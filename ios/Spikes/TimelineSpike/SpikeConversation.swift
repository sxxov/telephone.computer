import CoreClient
import DesignSystem
import SwiftUI

/// TimelineModel feeds the timeline to the list as the stream gives it, telling the meter of each update before the
/// list applies it.
@Observable
final class TimelineModel {
    let feed = TimelineFeed<TimelineRow>()
    /// The stream has ended, as the preload does once it has given every update.
    private(set) var ended = false
    private let setup: Setup

    init(setup: Setup) {
        self.setup = setup
    }

    /// Sends each update as it arrives; a preload sends the rows whole once the stream ends.
    func observe() async {
        var list: [TimelineRow] = []
        do {
            for try await update in setup.core.observeTimeline(ObserveTimelineRequest()) {
                if setup.preload {
                    update.apply(to: &list)
                } else {
                    send(update)
                }
            }
        } catch {
            preconditionFailure("the fake stream failed to decode")
        }
        if setup.preload { send(.snapshot(list)) }
        ended = true
    }

    private func send(_ update: Observed<TimelineRow>) {
        setup.meter?.willApply(update, to: feed.rows)
        if let reader = setup.reader {
            reader.send { feed.send(update) }
        } else {
            feed.send(update)
        }
    }
}

/// SpikeConversation is a conversation as RFC 6.4 lays it out: the timeline, and under it one bottom inset holding
/// the design system's reply sheet or the strip it shrinks to, and the composer, which the keyboard raises. The sheet
/// and the strip switch through ContentSwitch, as the app's do, so the inset changes under the app's own motion. The
/// sheet's toggle is the spike's own; the app opens the sheet from a suggestion.
struct SpikeConversation: View {
    let setup: Setup
    @State private var model: TimelineModel
    @State private var draft = ""
    @State private var ask = ""
    /// What the reply shows: the sheet, or the strip it shrinks to, each for the row it answers (the newest from
    /// someone else when the sheet first opened), or nothing.
    @State private var reply = Reply.none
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
        case .collection: CollectionTimeline(feed: model.feed, cell: bubble)
        case .stack: StackTimeline(rows: model.feed.rows, places: setup.places, cell: bubble)
        }
    }

    /// Each row is the design system's Bubble, alone: runs of one sender's messages come from the core, and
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

    private enum Reply: Hashable {
        case none
        case sheet(TimelineRow)
        case strip(TimelineRow)
    }

    private var bottom: some View {
        VStack(spacing: 0) {
            ContentSwitch(reply, motion: .rise) { shown in
                switch shown {
                case .none:
                    EmptyView()
                case .sheet(let row):
                    ReplySheet(
                        message: row, time: Self.time(row), options: Self.options, ask: $ask,
                        onPick: { draft = $0.text }, onCollapse: toggleSheet
                    )
                    .padding(.bottom, Tokens.Space.x2)
                case .strip(let row):
                    ReplyStrip(
                        quote: .init(senderName: row.senderName, fromMe: row.fromMe, text: row.text),
                        suggestions: Self.options.count, onOpen: toggleSheet, onClose: closeReply
                    )
                    .padding(.bottom, Tokens.Space.x2)
                }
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
            Text("\(model.feed.rows.count) rows · \(setup.meter?.summary ?? "no meter")")
                .accessibilityIdentifier("meter")
            Text(model.ended ? "stream ended" : "streaming")
                .accessibilityIdentifier("stream")
            Text(setup.pacer.summary)
                .accessibilityIdentifier("pacer")
            if let meter = setup.meter {
                Text(meter.resting ? "at rest" : "scrolling")
                    .accessibilityIdentifier("motion")
            }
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

    /// The suggestions button shrinks an open sheet to its strip, and otherwise opens the sheet: for the strip's row,
    /// or for the newest row from someone else.
    private func toggleSheet() {
        switch reply {
        case .sheet(let row):
            changeInset("sheet-close")
            reply = .strip(row)
        case .strip(let row):
            changeInset("sheet-open")
            reply = .sheet(row)
        case .none:
            let rows = model.feed.rows
            guard let row = rows.last(where: { !$0.fromMe }) ?? rows.last else { return }
            changeInset("sheet-open")
            reply = .sheet(row)
        }
    }

    /// Closing the strip ends the reply.
    private func closeReply() {
        changeInset("strip-close")
        reply = .none
    }

    /// Holds the stream back while the viewport changes, so the meter judges the change alone.
    private func changeInset(_ kind: String) {
        setup.gate.hold(for: .milliseconds(1500))
        setup.meter?.willChangeInset(kind)
    }
}
