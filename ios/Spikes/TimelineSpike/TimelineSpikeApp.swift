import CoreClient
import DesignSystem
import SwiftUI

/// The timeline spike (V2-21): one conversation over the fake stream, in the list the environment names, measured by
/// the UI tests beside it. Its environment, which the UI tests set:
/// - TIMELINE_LIST: collection (CollectionTimeline, the default) or stack (StackTimeline);
/// - TIMELINE_STREAM: live (one update per interval, the default) or preload (every update at once, then scroll);
/// - TIMELINE_INTERVAL_MS: the live interval, 100 by default;
/// - TIMELINE_PROBE: 0 turns the jump meter off, as the scroll measurements do, since it reads every frame.
@main
struct TimelineSpikeApp: App {
    private let setup = Setup(ProcessInfo.processInfo.environment)

    var body: some Scene {
        WindowGroup {
            SpikeConversation(setup: setup)
        }
    }
}

/// Setup is the spike's configuration and the objects its screen shares with the stream.
struct Setup {
    enum List: String {
        case collection, stack
    }

    let list: List
    let core: any CoreAPI
    let gate = StreamGate()
    let pacer = FramePacer()
    let probe: TimelineProbe?
    let meter: JumpMeter?
    let preload: Bool

    init(_ environment: [String: String]) {
        list = List(rawValue: environment["TIMELINE_LIST"] ?? "") ?? .collection
        preload = environment["TIMELINE_STREAM"] == "preload"
        let interval = Int(environment["TIMELINE_INTERVAL_MS"] ?? "") ?? 100
        if environment["TIMELINE_PROBE"] == "0" {
            probe = nil
            meter = nil
        } else {
            let probe = TimelineProbe()
            let meter = JumpMeter()
            probe.onFrame = { meter.frame($0) }
            self.probe = probe
            self.meter = meter
        }
        guard let file = Bundle.main.url(forResource: "timeline", withExtension: "pb"),
            let transport = try? StreamTransport(
                file: file, interval: preload ? nil : .milliseconds(interval), gate: gate)
        else {
            preconditionFailure("the app bundles no timeline.pb: run mise run build:fake-timeline")
        }
        core = CoreAPIClient(transport: transport)
    }
}
