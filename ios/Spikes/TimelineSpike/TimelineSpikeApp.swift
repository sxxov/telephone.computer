import CoreClient
import DesignSystem
import SwiftUI

/// The timeline spike (V2-21): one conversation over the fake stream, in the list the environment names, measured by
/// the UI tests beside it. Its environment, which the UI tests set:
/// - TIMELINE_LIST: collection (CollectionTimeline, the default) or stack (StackTimeline);
/// - TIMELINE_STREAM: live (one update per interval, the default) or preload (every update at once, then scroll);
/// - TIMELINE_INTERVAL_MS: the live interval, 100 by default;
/// - TIMELINE_METER: 0 turns the jump meter off, as the scroll measurements do, since it reads every frame.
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
    let meter: JumpMeter?
    /// What reads the list's frames for the meter, from its window's view tree, or from the stack's own report of its
    /// places (places).
    let sampler: Sampler?
    let places: StackPlaces?
    let preload: Bool

    init(_ environment: [String: String]) {
        list = List(rawValue: environment["TIMELINE_LIST"] ?? "") ?? .collection
        preload = environment["TIMELINE_STREAM"] == "preload"
        let interval = Int(environment["TIMELINE_INTERVAL_MS"] ?? "") ?? 100
        if environment["TIMELINE_METER"] == "0" {
            meter = nil
            sampler = nil
            places = nil
        } else {
            let meter = JumpMeter()
            self.meter = meter
            switch list {
            case .collection:
                let reader = CollectionReader()
                sampler = Sampler(meter: meter) { reader.frame(at: $0) }
                places = nil
            case .stack:
                let places = StackPlaces()
                sampler = Sampler(meter: meter) { places.frame(at: $0) }
                self.places = places
            }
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
