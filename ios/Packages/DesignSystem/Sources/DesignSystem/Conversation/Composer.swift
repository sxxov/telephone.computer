import SwiftUI

/// Composer is the bottom of a conversation (CH-8): Attach, the message field and Send, as three Liquid Glass shapes
/// (R-3). Attach is drawn only when it has an action: a chat whose source takes no files, or a screen with no picker
/// yet, shows the field and Send alone. The field grows line by line as the words do, keeping the corner it has at one
/// line. Send is off while the field is empty, and sending is always a tap on it; the composer has no refine button
/// (SU-3). It floats over the timeline, which the conversation keeps clear of it as the keyboard's bottom inset does.
public struct Composer: View {
    @Binding private var text: String
    private let placeholder: String
    private let focus: FocusState<Bool>.Binding?
    private let onAttach: (() -> Void)?
    private let onSend: () -> Void
    @StandaloneHit private var hit
    @FieldShape private var fieldShape

    /// The room a conversation leaves under the composer, above the home indicator or the keyboard. A line drawn in
    /// the composer's place keeps it too, so the timeline's bottom edge does not move between them.
    public static let bottomInset = Tokens.Space.x2

    /// focus, when given, is the field's focus, which a swipe to reply raises (C151).
    public init(
        text: Binding<String>,
        placeholder: String = "Message",
        focus: FocusState<Bool>.Binding? = nil,
        onAttach: (() -> Void)?,
        onSend: @escaping () -> Void
    ) {
        _text = text
        self.placeholder = placeholder
        self.focus = focus
        self.onAttach = onAttach
        self.onSend = onSend
    }

    public var body: some View {
        GlassEffectContainer(spacing: Tokens.Space.x2) {
            HStack(alignment: .bottom, spacing: Tokens.Space.x2) {
                if let onAttach {
                    Button(action: onAttach) {
                        StandaloneGlyph(symbol: "plus")
                            .foregroundStyle(.textPrimary)
                            .frame(width: hit, height: hit)
                            .contentShape(.circle)
                    }
                    .buttonStyle(.plain)
                    .glassEffect(.regular.interactive(), in: .circle)
                    .accessibilityLabel("Attach")
                    .standaloneIconButton()
                }
                field
                Button(action: onSend) {
                    StandaloneGlyph(symbol: "arrow.up")
                        .fontWeight(.semibold)
                        .foregroundStyle(canSend ? .textOnAccent : .textDisabled)
                        .frame(width: hit, height: hit)
                        .contentShape(.circle)
                }
                .buttonStyle(.plain)
                .glassEffect(canSend ? .regular.tint(.accentFill).interactive() : .regular, in: .circle)
                .disabled(!canSend)
                .accessibilityLabel("Send")
                .standaloneIconButton()
            }
        }
        .padding(.horizontal, Tokens.Space.x3)
    }

    private var canSend: Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    @ViewBuilder private var field: some View {
        let field = TextField(placeholder, text: $text, axis: .vertical)
            .font(Tokens.Typography.body)
            .foregroundStyle(.textPrimary)
            .lineLimit(1...Tokens.Count.composerLines)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, Tokens.Space.x4)
            .padding(.vertical, Tokens.Space.x2)
            .frame(minHeight: hit)
            .glassEffect(.regular.interactive(), in: fieldShape)
        if let focus {
            field.focused(focus)
        } else {
            field
        }
    }
}

#if DEBUG
    struct ComposerBoard: BoardSource {
        var board: Board {
            Board(page: .conversation) {
                Sample("Empty: Send is off") {
                    Composer(text: .constant(""), onAttach: {}, onSend: {})
                }
                Sample("A word: Send is on") {
                    Composer(text: .constant("On my way"), onAttach: {}, onSend: {})
                }
                Sample("Grown to three lines") {
                    Composer(
                        text: .constant(
                            "I'll pick up the cake on the way, and the candles if the shop still has them. "
                                + "Anything else we need?"),
                        onAttach: {}, onSend: {})
                }
                Sample("No Attach: the field and Send alone") {
                    Composer(text: .constant("On my way"), onAttach: nil, onSend: {})
                }
            }
        }
    }

    #Preview("Composer") { ComposerBoard() }
#endif
