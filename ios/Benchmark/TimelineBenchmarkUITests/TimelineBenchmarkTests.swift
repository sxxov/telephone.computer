import XCTest

/// The timeline benchmark's measurements, each run once per candidate list on the fake stream:
/// - flings: XCTest's scroll, hitch, CPU and memory metrics over fast flings through the loaded chat (as many rows as
///   tools/cmd/timeline's harnessRows), and again while the stream plays. The Simulator records no hitches for XCTest,
///   so the app's frame pacer counts them too, attached to the result as TIMELINE-HITCHES <list> <stream>;
/// - jumps: the app's jump meter over the stream at the bottom, while reading history, and through the keyboard and
///   the reply sheet. Its summary and incidents are attached to the result as TIMELINE-JUMPS <list>.
@MainActor
final class TimelineBenchmarkTests: XCTestCase {
    func testCollectionFlingsThroughTheLoadedChat() { measureFlings(list: "collection", stream: "preload") }
    func testStackFlingsThroughTheLoadedChat() { measureFlings(list: "stack", stream: "preload") }
    func testCollectionFlingsWhileTheStreamPlays() { measureFlings(list: "collection", stream: "live") }
    func testStackFlingsWhileTheStreamPlays() { measureFlings(list: "stack", stream: "live") }
    /// The chosen list never jumps: no hold moves, no follow misses, nothing moves late, and rows are drawn wherever
    /// they should be. And a drag while it glides at the bottom takes it into history: the first leaves it more than a
    /// screen above the bottom.
    func testCollectionHoldsWhatIsVisible() {
        let summary = measureJumps(list: "collection")
        XCTAssertEqual(count(summary), 0)
        XCTAssertEqual(parseBlank(summary), 0)
        XCTAssertGreaterThan(parseFirstScroll(summary) ?? 0, 1000)
    }
    /// The other candidate's jumps are measured, not judged.
    func testStackHoldsWhatIsVisible() { measureJumps(list: "stack") }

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

    private func measureFlings(list: String, stream: String) {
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
        // Paces the journey: two seconds of the loaded chat at rest, or of the stream, before the flings.
        sleep(2)
        let before = readPacer(app)
        measure(metrics: metrics, options: options) {
            for _ in 0..<5 { timeline.swipeDown(velocity: .fast) }
            for _ in 0..<5 { timeline.swipeUp(velocity: .fast) }
        }
        // The pacer publishes once a second: two publications after the flings count the frames they drew.
        for _ in 0..<2 { waitForChange(of: app.staticTexts["pacer"]) }
        let after = readPacer(app)
        let hitches = XCTAttachment(
            string: "hitches \(after[0] - before[0]) late \(after[1] - before[1]) ms frames \(after[2] - before[2])")
        hitches.name = "TIMELINE-HITCHES \(list) \(stream)"
        hitches.lifetime = .keepAlways
        add(hitches)
    }

    /// Waits until the meter has counted a window of a kind, which it does once the window closes.
    private func waitForWindow(_ kind: String, in meter: XCUIElement) {
        let counted = NSPredicate(format: "label CONTAINS %@", "; \(kind) ")
        let done = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: counted, object: meter)], timeout: 20)
        XCTAssertEqual(done, .completed, "the meter counted no \(kind) window")
    }

    /// Waits until no finger moves the list, its drags and their decelerations done.
    private func waitForRest(_ app: XCUIApplication) {
        let resting = NSPredicate(format: "label == %@", "at rest")
        let motion = app.staticTexts["motion"]
        let done = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: resting, object: motion)], timeout: 20)
        XCTAssertEqual(done, .completed, "the list never came to rest")
    }

    /// Waits until a readout's label changes from what it is now.
    private func waitForChange(of readout: XCUIElement) {
        let changed = NSPredicate(format: "label != %@", readout.label)
        let done = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: changed, object: readout)], timeout: 10)
        XCTAssertEqual(done, .completed, "the readout did not change")
    }

    /// The frame pacer's hitch count, hitch time in milliseconds and frame count so far.
    private func readPacer(_ app: XCUIApplication) -> [Int] {
        let words = app.staticTexts["pacer"].label.split(separator: " ")
        return [1, 3, 5].map { words.indices.contains($0) ? Int(words[$0]) ?? 0 : 0 }
    }

    @discardableResult
    private func measureJumps(list: String) -> String {
        let (app, timeline) = launch(list: list, stream: "live", meter: true, interval: 100)
        let meter = app.staticTexts["meter"]
        // Paces the journey: twelve seconds of the stream at the bottom.
        sleep(12)
        timeline.swipeDown()
        timeline.swipeDown()
        // Paces the journey: twelve seconds of the stream while the user reads history.
        sleep(12)
        for _ in 0..<4 { timeline.swipeUp(velocity: .fast) }
        waitForRest(app)
        app.descendants(matching: .any).matching(NSPredicate(format: "placeholderValue == %@", "Message")).firstMatch
            .tap()
        let keyboard = app.keyboards.firstMatch.waitForExistence(timeout: 10)
        // Each change of the viewport holds the stream back, so the meter judges it alone; the next update that comes
        // closes its window, which the summary then counts.
        waitForWindow("keyboard-up", in: meter)
        app.buttons["suggestions"].tap()
        waitForWindow("sheet-open", in: meter)
        app.buttons["suggestions"].tap()
        waitForWindow("sheet-close", in: meter)
        // The composer's field takes a return as a new line, so a drag down the list into the keyboard hides it, as
        // the keyboard's interactive dismissal does.
        timeline.swipeDown()
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 10))
        waitForRest(app)
        let label = meter.label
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
    private func parseFirstScroll(_ summary: String) -> Int? {
        summary.components(separatedBy: "scrolls [").dropFirst().first?.split(separator: " ").first.flatMap { Int($0) }
    }

    /// The frames in which the meter found rows not drawn where they should be, from its summary.
    private func parseBlank(_ summary: String) -> Int? {
        summary.components(separatedBy: "blank ").dropFirst().first?.split(separator: "/").first.flatMap { Int($0) }
    }

    /// The jumps the meter counted, from its summary.
    private func count(_ summary: String) -> Int? {
        summary.components(separatedBy: "jumps ").dropFirst().first?.split(separator: ";").first.flatMap { Int($0) }
    }
}
