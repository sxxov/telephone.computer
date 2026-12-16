import CoreClient
import Foundation
import Observation

/// LinkFlowModel runs one link on a network's flow, as the core's link steps lead it (RFC 5.3): it starts the link,
/// follows its one row from the first step to Complete or Failed, answers each step the person fills in, and cancels
/// the link when the person leaves. What the person typed stays in memory only, by field id, so a link started again
/// fills in the same fields; it never reaches the core but in a submission.
@Observable
final class LinkFlowModel {
    /// Where the link stands.
    private(set) var stage: Stage = .starting
    /// The flow's network and words, once LinkFlows has answered; nil before it, and when the build has no such flow.
    private(set) var flow: LinkFlow?
    /// Each field's value as typed, by the field's id. A phone field holds the number after its dial code.
    var typed: [String: String] = [:]
    /// Each phone field's dial code, by the field's id.
    var dialCodes: [String: String] = [:]
    /// The link's current start, which keys the view's run, so a restart begins a new one.
    private(set) var run = UUID()
    private let core: any CoreAPI
    private let flowKey: String
    private var linkKey: String?
    /// Set by a restart that answers the first step itself once what was typed fills every field it needs.
    private var submitsWhenFilled = false

    init(core: any CoreAPI, flowKey: String, stage: Stage = .starting, flow: LinkFlow? = nil) {
        self.core = core
        self.flowKey = flowKey
        self.stage = stage
        self.flow = flow
    }

    /// The network's name, as its connector gives it, or empty until LinkFlows has answered.
    var networkName: String { flow?.networkName ?? "" }

    /// Starts the link and follows its steps until it ends, or until the view goes.
    func follow() async {
        do {
            if flow == nil {
                flow = try await core.linkFlows().flows.first { $0.key == flowKey }
            }
            let started = try await core.startLink(StartLinkRequest(flowKey: flowKey))
            linkKey = started.linkKey
            var rows: [LinkStep] = []
            for try await update in core.observeLink(ObserveLinkRequest(linkKey: started.linkKey)) {
                update.apply(to: &rows)
                guard let row = rows.first else {
                    stage = .ended(.stopped)
                    continue
                }
                await show(row)
            }
        } catch {
            if !Task.isCancelled {
                stage = .ended(.unreachable)
            }
        }
    }

    /// Answers the step on screen with what was typed. The core's next row moves the screen on; until it comes, the
    /// screen says it is asking the network.
    func submit() async {
        guard case .step(let row) = stage, case .userInput(let input) = row.kind, let linkKey else { return }
        stage = .asking(row)
        let inputs = input.fields.map { LinkInput(id: $0.id, value: readValue(of: $0)) }
        do {
            let answer = try await core.submitLinkStep(
                SubmitLinkStepRequest(linkKey: linkKey, stepKey: row.key, inputs: inputs))
            switch answer {
            case .accepted, .refused:
                // Either way the link's row says what comes next: the next step, this one with its error, or the end.
                break
            }
        } catch {
            stage = .ended(.unreachable)
        }
    }

    /// Starts the link again, filling in what was typed. With submit set, the first step is answered as soon as that
    /// fills it, so "Get a new code" shows a new code with no second tap.
    func restart(submit: Bool) {
        submitsWhenFilled = submit
        stage = .starting
        linkKey = nil
        run = UUID()
    }

    /// Cancels the link when the person leaves before it ended, so nothing is linked behind their back. The cancel
    /// outlives the screen, so it runs in a task of its own, which a test awaits.
    @discardableResult
    func leave() -> Task<Void, Never>? {
        guard let linkKey, !stage.isEnded else { return nil }
        self.linkKey = nil
        return Task { [core] in try? await core.cancelLink(CancelLinkRequest(linkKey: linkKey)) }
    }

    /// The value a field sends. A phone number in international format goes as typed, and any other after its dial
    /// code, with the "+" the core requires if the person left it out; an emptied code sends the default, which the
    /// emptied field shows as its prompt. The core cleans and checks the number and puts what is wrong on the field, so
    /// nothing here drops a character the person typed.
    func readValue(of field: LinkField) -> String {
        let value = typed[field.id, default: ""]
        guard field.type == .phoneNumber, !value.hasPrefix("+") else { return value }
        let typedCode = readDialCode(of: field)
        let code = typedCode.isEmpty ? LinkingWords.defaultDialCode : typedCode
        return (code.hasPrefix("+") ? code : "+" + code) + value
    }

    /// A phone field's dial code, Malaysia's until the person changes it (CN-1).
    func readDialCode(of field: LinkField) -> String {
        dialCodes[field.id, default: LinkingWords.defaultDialCode]
    }

    private func show(_ row: LinkStep) async {
        switch row.kind {
        case .complete:
            stage = .ended(.complete)
        case .failed(let failed):
            stage = .ended(.failed(failed.message))
        case .userInput(let input):
            stage = .step(row)
            if submitsWhenFilled && input.fields.allSatisfy({ $0.optional || !typed[$0.id, default: ""].isEmpty }) {
                submitsWhenFilled = false
                await submit()
            }
        case .displayAndWait, .cookies:
            stage = .step(row)
        }
    }
}

extension LinkFlowModel {
    /// Where a link stands.
    enum Stage: Equatable {
        /// StartLink is on its way, and no step has come.
        case starting
        /// A step waits on the person or on the network.
        case step(LinkStep)
        /// The person answered this step, and the network has not yet given the next.
        case asking(LinkStep)
        /// The link is over.
        case ended(Ending)

        var isEnded: Bool {
            if case .ended = self { return true }
            return false
        }
    }

    /// How a link ended.
    enum Ending: Equatable {
        /// The account is linked.
        case complete
        /// The network or its connector gave up, with its message.
        case failed(String)
        /// The core ended the link with no last step: another start of the same flow took its place.
        case stopped
        /// The core did not answer.
        case unreachable
    }
}
