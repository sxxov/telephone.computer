import XCTest

/// The timeline spike's measurements (V2-21), each run once per candidate list on the fake stream:
/// - flings: XCTest's scroll, hitch, CPU and memory metrics over fast flings through the loaded 10,000 rows, and again
///   while the stream plays. The Simulator records no hitches for XCTest, so the app's frame pacer counts them too,
///   attached to the result as TIMELINE-HITCHES <list> <stream>;
/// - jumps: the app's jump meter over the stream at the bottom, while reading history, and through the keyboard and
///   the reply sheet. Its summary is attached to the result as TIMELINE-JUMPS <list>.
@MainActor
final class TimelineSpikeTests: XCTestCase {
    func testCollectionFlingsThroughTheLoadedChat() { flings(list: "collection", stream: "preload") }
    func testStackFlingsThroughTheLoadedChat() { flings(list: "stack", stream: "preload") }
    func testCollectionFlingsWhileTheStreamPlays() { flings(list: "collection", stream: "live") }
    func testStackFlingsWhileTheStreamPlays() { flings(list: "stack", stream: "live") }
    func testCollectionHoldsWhatIsVisible() { jumps(list: "collection") }
    func testStackHoldsWhatIsVisible() { jumps(list: "stack") }

    private func launch(list: String, stream: String, probe: Bool, interval: Int) -> (XCUIApplication, XCUIElement) {
        let app = XCUIApplication()
        app.launchEnvironment = [
            "TIMELINE_LIST": list, "TIMELINE_STREAM": stream, "TIMELINE_PROBE": probe ? "1" : "0",
            "TIMELINE_INTERVAL_MS": String(interval),
        ]
        app.launch()
        let timeline = app.descendants(matching: .any)["timeline"]
        XCTAssertTrue(timeline.waitForExistence(timeout: 60))
        return (app, timeline)
    }

    private func flings(list: String, stream: String) {
        let (app, timeline) = launch(list: list, stream: stream, probe: false, interval: 60)
        if stream == "preload" {
            let label = NSPredicate(format: "label BEGINSWITH %@", "\(10_000.formatted()) rows")
            let loaded = app.staticTexts.matching(label).firstMatch
            XCTAssertTrue(loaded.waitForExistence(timeout: 120))
        }
        let options = XCTMeasureOptions()
        options.iterationCount = 5
        let metrics: [any XCTMetric] = [
            XCTOSSignpostMetric.scrollingAndDecelerationMetric, XCTHitchMetric(application: app),
            XCTCPUMetric(application: app), XCTMemoryMetric(application: app),
        ]
        sleep(2)
        let before = pacer(app)
        measure(metrics: metrics, options: options) {
            for _ in 0..<5 { timeline.swipeDown(velocity: .fast) }
            for _ in 0..<5 { timeline.swipeUp(velocity: .fast) }
        }
        sleep(2)
        let after = pacer(app)
        let hitches = XCTAttachment(
            string: "hitches \(after[0] - before[0]) late \(after[1] - before[1]) ms frames \(after[2] - before[2])")
        hitches.name = "TIMELINE-HITCHES \(list) \(stream)"
        hitches.lifetime = .keepAlways
        add(hitches)
    }

    /// The frame pacer's hitch count, hitch time in milliseconds and frame count so far.
    private func pacer(_ app: XCUIApplication) -> [Int] {
        let words = app.staticTexts["pacer"].label.split(separator: " ")
        return [1, 3, 5].map { words.indices.contains($0) ? Int(words[$0]) ?? 0 : 0 }
    }

    private func jumps(list: String) {
        let (app, timeline) = launch(list: list, stream: "live", probe: true, interval: 100)
        sleep(12)
        timeline.swipeDown()
        timeline.swipeDown()
        sleep(12)
        for _ in 0..<4 { timeline.swipeUp(velocity: .fast) }
        sleep(3)
        app.textFields["composer"].tap()
        sleep(3)
        let keyboard = app.keyboards.count > 0
        app.buttons["suggestions"].tap()
        sleep(3)
        app.buttons["suggestions"].tap()
        sleep(3)
        app.typeText("\n")
        sleep(3)
        let summary = XCTAttachment(string: "keyboard=\(keyboard): \(app.staticTexts["probe"].label)")
        summary.name = "TIMELINE-JUMPS \(list)"
        summary.lifetime = .keepAlways
        add(summary)
    }
}
