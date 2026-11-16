import SwiftUI

/// Pill is one filter in a row of them, such as a Space over the chat list (R-7): its name and, quieter, its count,
/// on Liquid Glass (R-3), and on the accent once chosen. It grows with the text from its least height.
public struct Pill: View {
    private let label: String
    private let count: Int?
    private let selected: Bool
    private let action: () -> Void
    @ScaledMetric(relativeTo: Tokens.TextStyle.smallButton) private var height = Tokens.Size.pill

    /// count is the filter's unread count, left out at none.
    public init(_ label: String, count: Int? = nil, selected: Bool, action: @escaping () -> Void) {
        self.label = label
        self.count = count
        self.selected = selected
        self.action = action
    }

    public var body: some View {
        Button(action: action) {
            HStack(spacing: Tokens.Space.x1) {
                Text(label)
                    .foregroundStyle(selected ? .textOnAccent : .textPrimary)
                if let count, count > 0 {
                    Text(count, format: .number)
                        .monospacedDigit()
                        .foregroundStyle(selected ? .textOnAccentSecondary : .textSecondary)
                }
            }
            .font(Tokens.Typography.smallButton)
            .lineLimit(1)
            .padding(.horizontal, Tokens.Space.x3)
            .frame(minHeight: height)
            .contentShape(.capsule)
        }
        .buttonStyle(.plain)
        .glassEffect(selected ? .regular.tint(.accentFill).interactive() : .regular.interactive(), in: .capsule)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// PillBar is the row of filter pills under the chat list's search field (R-7): it scrolls sideways, is at least the
/// hit target high with the pills centred in it, ends with the add button, and dissolves into its surface at its
/// trailing end while more pills follow.
public struct PillBar<Pills: View>: View {
    private let onAdd: () -> Void
    private let addLabel: String
    @ViewBuilder private let pills: Pills
    @ScaledMetric(relativeTo: Tokens.TextStyle.smallButton) private var height = Tokens.Size.pill

    public init(addLabel: String, onAdd: @escaping () -> Void, @ViewBuilder pills: () -> Pills) {
        self.addLabel = addLabel
        self.onAdd = onAdd
        self.pills = pills()
    }

    public var body: some View {
        ScrollView(.horizontal) {
            GlassEffectContainer(spacing: Tokens.Space.x2) {
                HStack(spacing: Tokens.Space.x2) {
                    pills
                    Button(action: onAdd) {
                        Image(systemName: "plus")
                            .font(Tokens.Typography.smallButton)
                            .foregroundStyle(.textPrimary)
                            .frame(width: height, height: height)
                            .contentShape(.circle)
                    }
                    .buttonStyle(.plain)
                    .glassEffect(.regular.interactive(), in: .circle)
                    .accessibilityLabel(addLabel)
                }
                .frame(minHeight: Tokens.Size.hit)
            }
        }
        .contentMargins(.horizontal, Tokens.Layout.screenMarginList, for: .scrollContent)
        .scrollIndicators(.hidden)
        .mask {
            HStack(spacing: 0) {
                Rectangle()
                LinearGradient(colors: [.black, .clear], startPoint: .leading, endPoint: .trailing)
                    .frame(width: Tokens.Layout.chipBarEndFade)
            }
        }
    }
}

#if DEBUG
    struct PillsBoard: BoardSource {
        var board: Board {
            Board(page: .screen) {
                Sample("All chosen; Spaces with their unread counts; the add button last") {
                    PillBar(
                        addLabel: "New Space", onAdd: {},
                        pills: {
                            Pill("All", count: 4, selected: true) {}
                            Pill("Family", count: 12, selected: false) {}
                            Pill("Office", selected: false) {}
                            Pill("Book club", count: 1, selected: false) {}
                            Pill("Garden", selected: false) {}
                        })
                }
                Sample("A Space chosen") {
                    PillBar(
                        addLabel: "New Space", onAdd: {},
                        pills: {
                            Pill("All", count: 4, selected: false) {}
                            Pill("Family", count: 12, selected: true) {}
                        })
                }
            }
        }
    }

    #Preview("Pills") { PillsBoard() }
#endif
