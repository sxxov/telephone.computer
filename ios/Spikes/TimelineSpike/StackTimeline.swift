import DesignSystem
import SwiftUI

/// StackTimeline is a conversation's rows in a SwiftUI ScrollView over a LazyVStack, oldest at the top and never
/// inverted (RFC 6.4), as SwiftUI means a chat to be built: the scroll view anchors to the bottom
/// (defaultScrollAnchor), and its one position (scrollPosition) holds the bottom edge from the first rows and with each
/// new row while at the bottom, or else the row at the viewport's bottom once the user scrolls, so the row on screen
/// stays as rows arrive elsewhere. Changes animate on the glide spring (C150). It is the timeline spike's second
/// candidate (V2-21), which the spike did not choose; it stays here so the measurements can be run again.
struct StackTimeline<Row: Identifiable & Equatable, Cell: View>: View where Row.ID: Sendable {
    let rows: [Row]
    /// Where the harness reads the rows' places, while the meter is on.
    let places: StackPlaces?
    let cell: (Row) -> Cell
    @State private var position = ScrollPosition(idType: Row.ID.self)

    init(rows: [Row], places: StackPlaces? = nil, @ViewBuilder cell: @escaping (Row) -> Cell) {
        self.rows = rows
        self.places = places
        self.cell = cell
    }

    var body: some View {
        ScrollView {
            LazyVStack(spacing: 0) {
                ForEach(rows) { row in
                    if let places {
                        cell(row).modifier(PlaceReport(id: AnyHashable(row.id), places: places))
                    } else {
                        cell(row)
                    }
                }
            }
            .scrollTargetLayout()
            .padding(.horizontal, Tokens.Layout.screenMarginList)
            .padding(.vertical, Tokens.Space.x2)
            .coordinateSpace(.named(StackPlaces.space))
        }
        .scrollPosition($position, anchor: .bottom)
        .defaultScrollAnchor(.bottom)
        .scrollDismissesKeyboard(.interactively)
        // The position holds the bottom edge from the first rows, and again with each new row while it holds the
        // bottom edge or the newest row.
        .onChange(of: rows.last?.id) { before, _ in
            if before == nil {
                position.scrollTo(edge: .bottom)
            } else if position.edge == .bottom || position.viewID(type: Row.ID.self) == before {
                withAnimation(.spring(Tokens.Motion.spatialGlide)) { position.scrollTo(edge: .bottom) }
            }
        }
        .animation(.spring(Tokens.Motion.spatialGlide), value: rows)
        .onScrollGeometryChange(for: ScrollGeometry.self) {
            $0
        } action: { _, geometry in
            places?.geometry = geometry
        }
        .onScrollPhaseChange { _, phase in places?.scrolling = phase != .idle }
        .accessibilityIdentifier("timeline")
    }
}

/// StackPlaces holds what the harness reads of a StackTimeline, which draws its rows in no view of their own: each
/// laid-out row's frame in the content, the scroll geometry and phase, as SwiftUI reports them. It is no observable
/// state, so writing it draws nothing. SwiftUI reports where the list stands, not where it is drawn, and the list's
/// glides are SwiftUI's own, so the harness counts none.
final class StackPlaces: FrameReader {
    nonisolated static let space = "timeline.content"
    var rows: [AnyHashable: CGRect] = [:]
    var geometry: ScrollGeometry?
    var scrolling = false

    func tick(_ tick: Tick) {}

    func frame(at tick: Tick) -> TimelineFrame? {
        guard let geometry else { return nil }
        let top = geometry.contentOffset.y + geometry.contentInsets.top
        let bottom = geometry.visibleRect.maxY - geometry.contentInsets.bottom
        let highest = geometry.contentSize.height + geometry.contentInsets.bottom - geometry.visibleRect.height
        var visible: [AnyHashable: TimelineFrame.Place] = [:]
        for (id, frame) in rows where frame.maxY > top && frame.minY < bottom {
            visible[id] = TimelineFrame.Place(standing: frame.minY...frame.maxY, drawn: frame.minY...frame.maxY)
        }
        return TimelineFrame(
            time: tick.start, rows: visible, viewport: top...bottom, drawnViewport: top...bottom, scrolling: scrolling,
            glided: 0, blank: 0, atBottom: geometry.contentOffset.y >= highest - 1,
            content: geometry.contentSize.height)
    }
}

/// PlaceReport writes a row's frame in the content to the harness's places while the row is laid out.
struct PlaceReport: ViewModifier {
    let id: AnyHashable
    let places: StackPlaces

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: CGRect.self) {
                $0.frame(in: .named(StackPlaces.space))
            } action: { frame in
                places.rows[id] = frame
            }
            .onDisappear { places.rows[id] = nil }
    }
}
