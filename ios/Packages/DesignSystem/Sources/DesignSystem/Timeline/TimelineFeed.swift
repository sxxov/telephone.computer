import CoreClient
import Observation

/// TimelineFeed carries a timeline's updates, the core's Observed<Row>, from the screen's model to its list, in order.
/// The list applies each update's changes as it is sent, so SwiftUI's batching of view updates loses none, and the list
/// never works out again what the core already says changed (RFC 8.4: the core owns timeline order and edits; the UI
/// applies its diffs).
@Observable
public final class TimelineFeed<Row: ObservedRow> {
    /// The rows the updates sent so far have built, for what else the screen draws from them.
    public private(set) var rows: [Row] = []
    /// The list showing the feed, which applies each update as it is sent.
    @ObservationIgnored var list: ((Observed<Row>) -> Void)?

    public init() {}

    /// Applies an update to the rows, and has the list apply it.
    public func send(_ update: Observed<Row>) {
        update.apply(to: &rows)
        list?(update)
    }

    /// Has the list draw these rows again, in place and through its own item animation, when what the screen draws
    /// them with changes and the rows do not, as when a sheet takes over from a row's part. A key no row has is
    /// skipped.
    public func refresh(_ keys: Set<String>) {
        let drawn = rows.filter { keys.contains($0.key) }
        guard !drawn.isEmpty else { return }
        list?(.changes(rows: drawn, drawn.indices.map { .update(RowChange.Update(row: UInt32($0))) }))
    }
}

/// RowKeys is what an update changes, by key, read from its RowChange list: the rows it inserts, changes in place,
/// removes and moves, and the rows it inserts or moves one after.
public struct RowKeys: Sendable {
    public var inserted: Set<String> = []
    public var changed: Set<String> = []
    public var removed: Set<String> = []
    public var moved: Set<String> = []
    /// The rows after which the update inserts or moves one; the empty key stands for the top.
    public var after: Set<String> = []

    /// Every row the update inserts, changes, removes or moves.
    public var touched: Set<String> { inserted.union(changed).union(removed).union(moved) }
}

extension Observed {
    /// The keys the update's changes name, or nil for a snapshot, which replaces every row.
    public var keys: RowKeys? {
        guard case .changes(let rows, let changes) = self else { return nil }
        var keys = RowKeys()
        for change in changes {
            switch change {
            case .insert(let insert):
                keys.inserted.insert(rows[Int(insert.row)].key)
                keys.after.insert(insert.afterKey)
            case .update(let update): keys.changed.insert(rows[Int(update.row)].key)
            case .remove(let remove): keys.removed.insert(remove.key)
            case .move(let move):
                keys.moved.insert(move.key)
                keys.after.insert(move.afterKey)
            }
        }
        return keys
    }
}
