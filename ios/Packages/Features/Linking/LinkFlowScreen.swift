import CoreClient
import DesignSystem
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// LinkFlowScreen is one link in progress (Route.linkFlow): each of the core's link steps drawn once for every network
/// on a flow page. The page shows what the step asks, the wait after an answer ("Asking WhatsApp for a code", within
/// the connector's own minute), the code to type with Copy and "Get a new code", and the end: Complete, which opens
/// the chats, or Failed, with the network's message, its own app named as the way on, and Start again. Every wait has
/// Back, which cancels the link.
public struct LinkFlowScreen: View {
    @State private var model: LinkFlowModel
    private let done: () -> Void

    /// done is what Complete's "Open my chats" does: its caller's way back to the chats.
    public init(core: any CoreAPI, flowKey: String, done: @escaping () -> Void) {
        _model = State(initialValue: LinkFlowModel(core: core, flowKey: flowKey))
        self.done = done
    }

    fileprivate init(model: LinkFlowModel) {
        _model = State(initialValue: model)
        done = {}
    }

    public var body: some View {
        page
            .navigationBarTitleDisplayMode(.inline)
            .task(id: model.run) { await model.follow() }
            .onDisappear { model.leave() }
    }

    @ViewBuilder private var page: some View {
        switch model.stage {
        case .starting:
            FlowPage(
                title: LinkingWords.makeLinkTitle(network), subtitle: detail,
                primary: FlowAction(LinkingWords.next, waiting: true) {})
        case .step(let row):
            drawStep(row, asking: false)
        case .asking(let row):
            drawStep(row, asking: true)
        case .ended(let ending):
            drawEnd(ending)
        }
    }

    private var network: String { model.networkName }

    private var detail: String { model.flow?.detail ?? "" }

    @ViewBuilder
    private func drawStep(_ row: LinkStep, asking: Bool) -> some View {
        switch row.kind {
        case .userInput(let input):
            FlowPage(
                title: LinkingWords.makeLinkTitle(network), subtitle: detail,
                note: asking ? LinkingWords.makeAsking(network) : nil,
                primary: FlowAction(LinkingWords.next, waiting: asking) { Task { await model.submit() } }
            ) {
                LinkFields(model: model, fields: input.fields, error: row.error, disabled: asking)
            }
        case .displayAndWait(let wait):
            drawWait(wait, instructions: row.instructions)
        case .cookies:
            drawUnsupported()
        case .complete, .failed:
            // The model ends the link on either, so the page never draws them as a step.
            EmptyView()
        }
    }

    @ViewBuilder
    private func drawWait(_ wait: LinkStepKind.DisplayAndWait, instructions: String) -> some View {
        switch wait.display {
        case .code, .emoji:
            FlowPage(
                title: LinkingWords.codeTitle, subtitle: LinkingWords.makeCodeSubtitle(network),
                note: LinkingWords.makeCodeWaiting(network),
                primary: FlowAction(LinkingWords.copyCode) { copySecret(wait.data) },
                secondary: FlowAction(LinkingWords.newCode) { model.restart(submit: true) }
            ) {
                PairingCode(wait.data)
            }
        case .nothing:
            FlowPage(
                title: LinkingWords.makeLinkTitle(network), subtitle: instructions,
                note: LinkingWords.makeCodeWaiting(network), primary: nil)
        case .qr:
            drawUnsupported()
        }
    }

    /// Copies the link's secret to this phone's pasteboard alone, never Universal Clipboard's other devices.
    private func copySecret(_ secret: String) {
        UIPasteboard.general.setItems([[UTType.plainText.identifier: secret]], options: [.localOnly: true])
    }

    /// A step no screen draws yet: the person can only go back, and keeps the network's own app.
    private func drawUnsupported() -> some View {
        FlowPage(
            title: LinkingWords.makeLinkTitle(network), subtitle: LinkingWords.makeUnsupported(network),
            note: LinkingWords.makeFallback(network), primary: nil)
    }

    @ViewBuilder
    private func drawEnd(_ ending: LinkFlowModel.Ending) -> some View {
        switch ending {
        case .complete:
            FlowPage(
                title: LinkingWords.makeCompleteTitle(network), subtitle: LinkingWords.completeSubtitle,
                primary: FlowAction(LinkingWords.openChats, run: done))
        case .failed(let message):
            drawFailed(message)
        case .stopped:
            drawFailed(LinkingWords.stopped)
        case .unreachable:
            drawFailed(LinkingWords.unreachable)
        }
    }

    private func drawFailed(_ message: String) -> some View {
        FlowPage(
            title: LinkingWords.makeFailedTitle(network), subtitle: message, note: LinkingWords.makeFallback(network),
            primary: FlowAction(LinkingWords.startAgain) { model.restart(submit: false) })
    }
}

#if DEBUG
    /// The link as it stands at a stage, over a fake whose StartLink never answers, so the stage stays as drawn.
    private func makeLinkPreview(_ stage: LinkFlowModel.Stage, typed: [String: String] = [:]) -> some View {
        var core = FakeCoreAPI()
        core.onStartLink = { _ in
            await withUnsafeContinuation { (_: UnsafeContinuation<Void, Never>) in }
            throw CancellationError()
        }
        let model = LinkFlowModel(core: core, flowKey: whatsAppFlow.key, stage: stage, flow: whatsAppFlow)
        model.typed = typed
        return NavigationStack { LinkFlowScreen(model: model) }
    }

    /// WhatsApp's one field on its first step, as its connector gives it.
    nonisolated private let phoneField = LinkField(
        id: "phone_number", type: .phoneNumber, name: "Phone number",
        detail: "Your WhatsApp phone number in international format")

    /// WhatsApp's first step, as its connector gives it: the phone number.
    nonisolated private let phoneStep = LinkStep(
        key: "fi.mau.whatsapp.login.phone#1", kind: .userInput(LinkStepKind.UserInput(fields: [phoneField])))

    /// The pairing code step, with WhatsApp's code.
    nonisolated private let codeStep = LinkStep(
        key: "fi.mau.whatsapp.login.code#2",
        instructions: "Input the pairing code in the WhatsApp mobile app to log in",
        kind: .displayAndWait(LinkStepKind.DisplayAndWait(display: .code, data: "K7Q2-9XMB")))

    /// A QR step, which WhatsApp no longer lists and no screen draws.
    nonisolated private let qrStep = LinkStep(
        key: "fi.mau.whatsapp.login.qr#2",
        kind: .displayAndWait(LinkStepKind.DisplayAndWait(display: .qr, data: "qr")))

    /// StartLink on its way.
    public struct LinkFlowScreenStarting: View {
        public init() {}

        public var body: some View { makeLinkPreview(.starting) }
    }

    /// The number, empty.
    public struct LinkFlowScreenNumber: View {
        public init() {}

        public var body: some View { makeLinkPreview(.step(phoneStep)) }
    }

    /// The number the core refused, with its error.
    public struct LinkFlowScreenNumberRefused: View {
        public init() {}

        public var body: some View {
            var refused = phoneStep
            refused.error = "Invalid phone number"
            return makeLinkPreview(.step(refused), typed: ["phone_number": "12"])
        }
    }

    /// After Continue, until WhatsApp's code comes.
    public struct LinkFlowScreenAsking: View {
        public init() {}

        public var body: some View { makeLinkPreview(.asking(phoneStep), typed: ["phone_number": "12 345 6789"]) }
    }

    /// The code to type into WhatsApp.
    public struct LinkFlowScreenCode: View {
        public init() {}

        public var body: some View { makeLinkPreview(.step(codeStep)) }
    }

    /// A step this build cannot draw: why, with Back alone.
    public struct LinkFlowScreenUnsupported: View {
        public init() {}

        public var body: some View { makeLinkPreview(.step(qrStep)) }
    }

    /// The link failed, with the connector's message.
    public struct LinkFlowScreenFailed: View {
        public init() {}

        public var body: some View {
            makeLinkPreview(.ended(.failed("Entering code or scanning QR timed out. Please try again.")))
        }
    }

    /// The account is linked.
    public struct LinkFlowScreenComplete: View {
        public init() {}

        public var body: some View { makeLinkPreview(.ended(.complete)) }
    }

    #Preview("Starting") { LinkFlowScreenStarting() }
    #Preview("Number") { LinkFlowScreenNumber() }
    #Preview("NumberRefused") { LinkFlowScreenNumberRefused() }
    #Preview("Asking") { LinkFlowScreenAsking() }
    #Preview("Code") { LinkFlowScreenCode() }
    #Preview("Unsupported") { LinkFlowScreenUnsupported() }
    #Preview("Failed") { LinkFlowScreenFailed() }
    #Preview("Complete") { LinkFlowScreenComplete() }
#endif
