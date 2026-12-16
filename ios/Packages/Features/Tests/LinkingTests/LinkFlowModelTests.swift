import CoreClient
import Synchronization
import Testing

@testable import Linking

/// The link run over the core's generated fake: the steps it follows, what it submits, what a restart fills in, and
/// that leaving a wait cancels the link and leaving an ended one does not.
@MainActor struct LinkFlowModelTests {
    private static let phoneStep = LinkStep(
        key: "phone#1",
        kind: .userInput(
            LinkStepKind.UserInput(fields: [LinkField(id: "phone_number", type: .phoneNumber, name: "Phone number")])))
    private static let codeStep = LinkStep(
        key: "code#2", kind: .displayAndWait(LinkStepKind.DisplayAndWait(display: .code, data: "K7Q2-9XMB")))
    private static let completeStep = LinkStep(
        key: "complete#3", kind: .complete(LinkStepKind.Complete(accountKey: "account")))

    @Test func aLinkFollowsItsStepsToComplete() async {
        let started = Recorder<StartLinkRequest>()
        var core = Self.makeCore(steps: [Self.phoneStep, Self.codeStep, Self.completeStep])
        core.onStartLink = { request in
            started.record(request)
            return StartLinkResponse(linkKey: "link")
        }
        let model = LinkFlowModel(core: core, flowKey: "whatsapp/phone")

        await model.follow()

        #expect(started.all == [StartLinkRequest(flowKey: "whatsapp/phone")])
        #expect(model.stage == .ended(.complete))
    }

    @Test func aFailedLinkEndsWithTheConnectorsMessage() async {
        let failed = LinkStep(key: "failed#2", kind: .failed(LinkStepKind.Failed(message: "Timed out")))
        let model = LinkFlowModel(core: Self.makeCore(steps: [Self.phoneStep, failed]), flowKey: "whatsapp/phone")

        await model.follow()

        #expect(model.stage == .ended(.failed("Timed out")))
    }

    @Test func continueSendsTheNumberAfterItsDialCodeAndWaitsOnTheNetwork() async {
        let submitted = Recorder<SubmitLinkStepRequest>()
        var core = Self.makeCore(steps: [Self.phoneStep])
        core.onSubmitLinkStep = { request in
            submitted.record(request)
            return .accepted
        }
        let model = LinkFlowModel(core: core, flowKey: "whatsapp/phone")
        await model.follow()
        model.typed["phone_number"] = "12-345 6789"

        await model.submit()

        let sent = SubmitLinkStepRequest(
            linkKey: "link", stepKey: "phone#1", inputs: [LinkInput(id: "phone_number", value: "+6012-345 6789")])
        #expect(submitted.all == [sent])
        #expect(model.stage == .asking(Self.phoneStep))
    }

    @Test func getANewCodeStartsAgainAndSendsWhatWasTyped() async {
        let submitted = Recorder<SubmitLinkStepRequest>()
        let keys = Mutex(["link1", "link2"])
        var core = Self.makeCore(steps: [Self.phoneStep])
        core.onStartLink = { _ in StartLinkResponse(linkKey: keys.withLock { $0.removeFirst() }) }
        core.onSubmitLinkStep = { request in
            submitted.record(request)
            return .accepted
        }
        let model = LinkFlowModel(core: core, flowKey: "whatsapp/phone")
        await model.follow()
        model.typed["phone_number"] = "123456789"
        model.dialCodes["phone_number"] = "+65"

        model.restart(submit: true)
        await model.follow()

        #expect(submitted.all.map(\.linkKey) == ["link2"])
        #expect(submitted.all.first?.inputs == [LinkInput(id: "phone_number", value: "+65123456789")])
        #expect(model.stage == .asking(Self.phoneStep))
    }

    @Test func anEmptiedDialCodeSendsTheDefault() {
        let model = LinkFlowModel(core: Self.makeCore(steps: []), flowKey: "whatsapp/phone")
        let field = LinkField(id: "phone_number", type: .phoneNumber, name: "Phone number")
        model.typed["phone_number"] = "123456789"
        model.dialCodes["phone_number"] = ""

        #expect(model.readValue(of: field) == "+60123456789")
    }

    @Test func aNumberInInternationalFormatSendsAsTyped() {
        let model = LinkFlowModel(core: Self.makeCore(steps: []), flowKey: "whatsapp/phone")
        let field = LinkField(id: "phone_number", type: .phoneNumber, name: "Phone number")
        model.typed["phone_number"] = "+60 12-345 6789"

        #expect(model.readValue(of: field) == "+60 12-345 6789")
    }

    @Test func aDialCodeTypedWithoutItsPlusSendsWithIt() {
        let model = LinkFlowModel(core: Self.makeCore(steps: []), flowKey: "whatsapp/phone")
        let field = LinkField(id: "phone_number", type: .phoneNumber, name: "Phone number")
        model.typed["phone_number"] = "7700 900123"
        model.dialCodes["phone_number"] = "44"

        #expect(model.readValue(of: field) == "+447700 900123")
    }

    @Test func startAgainFillsInWhatWasTypedAndWaitsForContinue() async {
        let submitted = Recorder<SubmitLinkStepRequest>()
        var core = Self.makeCore(steps: [Self.phoneStep])
        core.onSubmitLinkStep = { request in
            submitted.record(request)
            return .accepted
        }
        let model = LinkFlowModel(core: core, flowKey: "whatsapp/phone")
        await model.follow()
        model.typed["phone_number"] = "123456789"

        model.restart(submit: false)
        await model.follow()

        #expect(submitted.all.isEmpty)
        #expect(model.typed["phone_number"] == "123456789")
        #expect(model.stage == .step(Self.phoneStep))
    }

    @Test func leavingAWaitCancelsTheLink() async {
        let canceled = Recorder<CancelLinkRequest>()
        var core = Self.makeCore(steps: [Self.codeStep])
        core.onCancelLink = { canceled.record($0) }
        let model = LinkFlowModel(core: core, flowKey: "whatsapp/phone")
        await model.follow()

        await model.leave()?.value

        #expect(canceled.all == [CancelLinkRequest(linkKey: "link")])
    }

    @Test func leavingAnEndedLinkCancelsNothing() async {
        var core = Self.makeCore(steps: [Self.completeStep])
        core.onCancelLink = { _ in Issue.record("an ended link was canceled") }
        let model = LinkFlowModel(core: core, flowKey: "whatsapp/phone")
        await model.follow()

        #expect(model.leave() == nil)
    }

    @Test func aCoreThatStopsAnsweringEndsTheLinkWithTryAgain() async {
        var core = FakeCoreAPI()
        core.onStartLink = { _ in throw CoreAPIError.malformed("core.v1.StartLinkResponse") }
        let model = LinkFlowModel(core: core, flowKey: "whatsapp/phone")

        await model.follow()

        #expect(model.stage == .ended(.unreachable))
    }

    /// A core whose link, named "link", shows these steps one after another, each as the stream's one row, then ends.
    private static func makeCore(steps: [LinkStep]) -> FakeCoreAPI {
        var core = FakeCoreAPI()
        core.onLinkFlows = { LinkFlowsResponse(flows: [LinkFlow(key: "whatsapp/phone", networkName: "WhatsApp")]) }
        core.onStartLink = { _ in StartLinkResponse(linkKey: "link") }
        core.onObserveLink = { _ in
            AsyncThrowingStream { stream in
                for step in steps {
                    stream.yield(.snapshot([step]))
                }
                stream.finish()
            }
        }
        return core
    }
}

/// Recorder keeps what the fake core was asked, in order, from whichever task asked it.
private final class Recorder<Request: Sendable>: Sendable {
    private let requests = Mutex<[Request]>([])

    var all: [Request] { requests.withLock { $0 } }

    func record(_ request: Request) {
        requests.withLock { $0.append(request) }
    }
}
