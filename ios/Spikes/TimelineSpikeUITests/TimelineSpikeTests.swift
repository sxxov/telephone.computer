import XCTest

/// The timeline spike's measurements (V2-21), each run once per candidate list on the fake stream:
/// - flings: XCTest's scroll, hitch, CPU and memory metrics over fast flings through the loaded chat (as many rows as
///   tools/faketimeline's spikeRows), and again while the stream plays. The Simulator records no hitches for XCTest,
///   so the app's frame pacer counts them too, attached to the result as TIMELINE-HITCHES <list> <stream>;
/// - jumps: the app's jump meter over the stream at the bottom, while reading history, and through the keyboard and
///   the reply sheet. Its summary and incidents are attached to the result as TIMELINE-JUMPS <list>.
@MainActor
final class TimelineSpikeTests: XCTestCase {
    func testCollectionFlingsThroughTheLoadedChat() { flings(list: "collection", stream: "preload") }
    func testStackFlingsThroughTheLoadedChat() { flings(list: "stack", stream: "preload") }
    func testCollectionFlingsWhileTheStreamPlays() { flings(list: "collection", stream: "live") }
    func testStackFlingsWhileTheStreamPlays() { flings(list: "stack", stream: "live") }
    /// The chosen list never jumps: no hold moves, no follow misses, nothing moves late, and rows are drawn wherever
    /// they should be. And a drag while it glides at the bottom takes it into history: the first leaves it more than a
    /// screen above the bottom.
    func testCollectionHoldsWhatIsVisible() {
        let summary = jumps(list: "collection")
        XCTAssertEqual(count(summary), 0)
        XCTAssertEqual(blank(summary), 0)
        XCTAssertGreaterThan(firstScroll(summary) ?? 0, 1000)
    }
    /// The other candidate's jumps are measured, not judged.
    func testStackHoldsWhatIsVisible() { jumps(list: "stack") }

    private func launch(list: String, stream: String, meter: Bool, interval: Int) -> (XCUIApplication, XCUIElement) {
        let app = XCUIApplication()
        app.launchEnvironment = [
            "TIMELINE_LIST": list, "TIMELINE_STREAM": stream, "TIMELINE_METER": meter ? "1" : "0",
            "TIMELINE_INTERVAL_MS": String(interval),
        ]
        app.launch()
        let timeline = app.descendants(matching: .any)["timeline"]
        XCTAssertTrue(timeline.waitForExistence(timeout: 60))
        return (app, timeline)
    }

    private func flings(list: String, stream: String) {
        let (app, timeline) = launch(list: list, stream: stream, meter: false, interval: 60)
        if stream == "preload" {
            let ended = app.staticTexts.matching(NSPredicate(format: "label == %@", "stream ended")).firstMatch
            XCTAssertTrue(ended.waitForExistence(timeout: 120))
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

    @discardableResult
    private func jumps(list: String) -> String {
        let (app, timeline) = launch(list: list, stream: "live", meter: true, interval: 100)
        sleep(12)
        timeline.swipeDown()
        timeline.swipeDown()
        sleep(12)
        for _ in 0..<4 { timeline.swipeUp(velocity: .fast) }
        sleep(3)
        app.descendants(matching: .any).matching(NSPredicate(format: "placeholderValue == %@", "Message")).firstMatch
            .tap()
        sleep(3)
        let keyboard = app.keyboards.count > 0
        app.buttons["suggestions"].tap()
        sleep(3)
        app.buttons["suggestions"].tap()
        sleep(3)
        // The composer's field takes a return as a new line, so a drag down the list into the keyboard hides it, as
        // the keyboard's interactive dismissal does.
        timeline.swipeDown()
        sleep(3)
        let label = app.staticTexts["meter"].label
        let incidents = app.staticTexts["incidents"]
        let summary = XCTAttachment(
            string: "keyboard=\(keyboard): \(label)\n" + (incidents.exists ? incidents.label : "no incidents"))
        summary.name = "TIMELINE-JUMPS \(list)"
        summary.lifetime = .keepAlways
        add(summary)
        XCTAssertTrue(keyboard)
        return label
    }

    /// How far above the bottom, in points, the user's first scroll left the list, from the meter's summary.
    private func firstScroll(_ summary: String) -> Int? {
        summary.components(separatedBy: "scrolls [").dropFirst().first?.split(separator: " ").first.flatMap { Int($0) }
    }

    /// The frames in which the meter found rows not drawn where they should be, from its summary.
    private func blank(_ summary: String) -> Int? {
        summary.components(separatedBy: "blank ").dropFirst().first?.split(separator: "/").first.flatMap { Int($0) }
    }

    /// The jumps the meter counted, from its summary.
    private func count(_ summary: String) -> Int? {
        summary.components(separatedBy: "jumps ").dropFirst().first?.split(separator: ";").first.flatMap { Int($0) }
    }
}
