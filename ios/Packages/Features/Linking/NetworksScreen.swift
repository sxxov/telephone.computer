import CoreClient
import DesignSystem
import SwiftUI

/// NetworksScreen is linking's first screen (Route.link): one row per network the build can link, each showing its
/// first flow's detail, which pushes that flow's link. It is the same for every network, since its rows are the
/// connectors' own words.
public struct NetworksScreen: View {
    @State private var model: NetworksModel
    /// Flipped by Try again, which keys the read, so a tap reads the flows again.
    @State private var attempt = false

    public init(core: any CoreAPI) {
        _model = State(initialValue: NetworksModel(core: core))
    }

    public var body: some View {
        FlowPage(
            title: LinkingWords.networksTitle, subtitle: LinkingWords.networksSubtitle, note: LinkingWords.stayOnPhone,
            primary: model.failed ? FlowAction(LinkingWords.tryAgain) { attempt.toggle() } : nil
        ) {
            rows
        }
        .navigationBarTitleDisplayMode(.inline)
        .task(id: attempt) { await model.load() }
    }

    @ViewBuilder private var rows: some View {
        // Until LinkFlows answers, which the core does from memory at once, the slot stays empty rather than flashing
        // a spinner.
        if let networks = model.networks {
            VStack(spacing: Tokens.Layout.item) {
                ForEach(networks, id: \.key) { flow in
                    NavigationLink(value: Route.linkFlow(Route.LinkFlow(flowKey: flow.key))) {
                        NetworkRow(flow: flow)
                    }
                    .buttonStyle(.plain)
                }
            }
        } else if model.failed {
            Text(LinkingWords.networksFailed)
                .font(Tokens.Typography.body)
                .foregroundStyle(.statusFailure)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// One network's row: its name and what its flow asks of the person, in its connector's words.
private struct NetworkRow: View {
    let flow: LinkFlow

    var body: some View {
        HStack(spacing: Tokens.Layout.rowLeadingGap) {
            VStack(alignment: .leading, spacing: Tokens.Space.x1) {
                Text(flow.networkName)
                    .font(Tokens.Typography.rowTitleStrong)
                    .foregroundStyle(.textPrimary)
                Text(flow.detail)
                    .font(Tokens.Typography.supporting)
                    .foregroundStyle(.textSecondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .fixedSize(horizontal: false, vertical: true)
            Image(systemName: "chevron.forward")
                .font(Tokens.Typography.supportingStrong)
                .foregroundStyle(.textTertiary)
                .accessibilityHidden(true)
        }
        .padding(Tokens.Space.x4)
        .background(.surfaceScreenRaised, in: .rect(cornerRadius: Tokens.Radius.card))
        .contentShape(.rect)
    }
}

#if DEBUG
    /// WhatsApp's flow as the build lists it: the pairing-code flow, in the owner's words.
    nonisolated let whatsAppFlow = LinkFlow(
        key: "whatsapp/phone", networkName: "WhatsApp", name: "Pairing code",
        detail: "We only use your number to get your link code from WhatsApp. We never message your contacts.")

    /// The screen until LinkFlows answers, which this fake never does: the words, with no rows yet.
    public struct NetworksScreenLoading: View {
        public init() {}

        public var body: some View {
            var core = FakeCoreAPI()
            core.onLinkFlows = {
                await withUnsafeContinuation { (_: UnsafeContinuation<Void, Never>) in }
                throw CancellationError()
            }
            return NavigationStack { NetworksScreen(core: core) }
        }
    }

    /// The screen once LinkFlows has answered: WhatsApp's row.
    public struct NetworksScreenWhatsApp: View {
        public init() {}

        public var body: some View {
            var core = FakeCoreAPI()
            core.onLinkFlows = { LinkFlowsResponse(flows: [whatsAppFlow]) }
            return NavigationStack { NetworksScreen(core: core) }
        }
    }

    /// The screen when LinkFlows failed: why, and Try again.
    public struct NetworksScreenFailed: View {
        public init() {}

        public var body: some View {
            var core = FakeCoreAPI()
            core.onLinkFlows = { throw CoreAPIError.malformed("core.v1.LinkFlowsResponse") }
            return NavigationStack { NetworksScreen(core: core) }
        }
    }

    #Preview("Loading") { NetworksScreenLoading() }
    #Preview("WhatsApp") { NetworksScreenWhatsApp() }
    #Preview("Failed") { NetworksScreenFailed() }
#endif
