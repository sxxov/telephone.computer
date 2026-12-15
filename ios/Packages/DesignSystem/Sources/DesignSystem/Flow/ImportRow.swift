import CoreClient
import SwiftUI

/// ImportRow is one linked account's chat import, as the core's setup row gives it: the network's name and logo, which
/// the caller brings and which keeps a list avatar's size at every text size, the phase in words, the chats and
/// messages so far, and a bar that moves while the import does. The bar has no end to measure against, so it never
/// shows a share. A stuck import stops the bar and says why and what to do instead, in the amber of a status that
/// waits. A change of its words is announced, as a live region's is. VoiceOver reads the row as two elements, the
/// account's state and then what is wrong, so neither grows taller than a screen at the largest text.
public struct ImportRow<Logo: View>: View {
    private let network: String
    private let progress: SetupImport
    private let logo: Logo

    public init(network: String, progress: SetupImport, @ViewBuilder logo: () -> Logo) {
        self.network = network
        self.progress = progress
        self.logo = logo()
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: Tokens.Layout.item) {
            HStack(spacing: Tokens.Layout.rowLeadingGap) {
                logo
                    .frame(width: Tokens.Size.avatarList, height: Tokens.Size.avatarList)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: Tokens.Space.x0_5) {
                    Text(network)
                        .font(Tokens.Typography.rowTitleStrong)
                        .foregroundStyle(.textPrimary)
                    Text(phaseWords)
                        .font(Tokens.Typography.supporting)
                        .foregroundStyle(.textSecondary)
                    if let counts {
                        Text(counts)
                            .font(Tokens.Typography.supporting)
                            .foregroundStyle(.textSecondary)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .combine)
            if moving {
                ProgressView()
                    .progressViewStyle(.linear)
                    .tint(.accentFill)
                    .accessibilityHidden(true)
            }
            if let stuck = stuckWords {
                VStack(alignment: .leading, spacing: Tokens.Space.x1) {
                    Text(stuck.why)
                        .font(Tokens.Typography.supportingStrong)
                        .foregroundStyle(.statusOffline)
                    Text(stuck.fix)
                        .font(Tokens.Typography.supporting)
                        .foregroundStyle(.textPrimary)
                }
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityElement(children: .combine)
            }
        }
        .padding(Tokens.Space.x4)
        .background(.surfaceScreenRaised, in: .rect(cornerRadius: Tokens.Radius.card))
        .onChange(of: stuckWords?.why ?? phaseWords) { _, words in
            AccessibilityNotification.Announcement(words).post()
        }
    }

    /// The bar moves while chats may still arrive and nothing says they stopped.
    private var moving: Bool {
        progress.phase != .imported && stuckWords == nil
    }

    private var phaseWords: String {
        switch progress.phase {
        case .waiting: "Waiting for your phone"
        case .receiving: "Receiving chats"
        case .imported: "Imported"
        }
    }

    /// The counts, once a chat has arrived: before that both are zero, which the phase already says.
    private var counts: String? {
        guard progress.phase != .waiting else { return nil }
        let chats = progress.chats == 1 ? "1 chat" : "\(progress.chats.formatted()) chats"
        let messages = progress.messages == 1 ? "1 message" : "\(progress.messages.formatted()) messages"
        return "\(chats), \(messages)"
    }

    /// Why the import is stuck and what to do, or nil while it is not.
    private var stuckWords: (why: String, fix: String)? {
        guard progress.stuck else { return nil }
        switch progress.reason {
        case .phoneQuiet: return ("No new chats for a minute", "Keep \(network) open on your phone and connected")
        case .noSetupStuckReason: return nil
        }
    }
}

#if DEBUG
    struct ImportRowBoard: BoardSource {
        var board: Board {
            Board(page: .screen) {
                Sample("Waiting for the phone") {
                    row(SetupImport(phase: .waiting, reason: .noSetupStuckReason))
                }
                Sample("Receiving, with counts") {
                    row(SetupImport(phase: .receiving, chats: 12, messages: 340, reason: .noSetupStuckReason))
                }
                Sample("Stuck, with why and what to do") {
                    row(SetupImport(phase: .receiving, chats: 12, messages: 340, stuck: true, reason: .phoneQuiet))
                }
                Sample("Imported") {
                    row(SetupImport(phase: .imported, chats: 12, messages: 340, reason: .noSetupStuckReason))
                }
            }
        }

        /// WhatsApp's row, with a stand-in for the logo its caller brings: an avatar's neutral face, since no brand
        /// colour stands for a logo (NF-5), with its glyph at a share of the fixed circle, so it stays inside at every
        /// text size.
        private func row(_ progress: SetupImport) -> some View {
            ImportRow(network: "WhatsApp", progress: progress) {
                Monogram(text: "", symbol: "bubble.left.fill", size: Tokens.Size.avatarList)
                    .foregroundStyle(.contentAvatarInitials)
                    .background(.contentAvatarFill, in: .circle)
            }
            .padding(.horizontal, Tokens.Layout.screenMarginList)
        }
    }

    #Preview("ImportRow") { ImportRowBoard() }
#endif
