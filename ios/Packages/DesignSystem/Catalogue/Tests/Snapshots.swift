import Foundation
import Testing

/// The snapshot suites, one after another: each sets the catalogue app's one key window's root controller, and the
/// screens' suite suspends while a screen settles, so a suite running beside another would draw into its window.
@Suite(.serialized) @MainActor enum Snapshots {
    /// The same page IDs as the audit, so each selected preview is checked by both.
    static var selectedPages: Set<String>? {
        ProcessInfo.processInfo.environment["SNAPSHOT_PAGES"].map { Set($0.split(separator: ",").map(String.init)) }
    }
}

/// The file name swift-snapshot-testing gives an image, `<testName>.<named>.png`. It turns each run of anything but
/// word characters in either into one hyphen, so each here is words joined by single hyphens, which it keeps as
/// written: a name it would change fails here, rather than its image being reported as left over.
func formatImageName(_ testName: String, _ named: String) -> String {
    for part in [testName, named] {
        #expect(part.wholeMatch(of: /\w+(-\w+)*/) != nil, "\(part) is not words joined by hyphens: name it so")
    }
    return "\(testName).\(named).png"
}

/// Fails on an image in a suite's folder of images that its run did not compare, so a renamed or removed sample or
/// screen leaves no image behind for the art director to review. compared holds each image's file name, from
/// formatImageName, and file is the suite's source: swift-snapshot-testing keeps its images in __Snapshots__ beside
/// it, in a folder named as the file is, without its extension.
func expectNoImageLeftOver(compared: Set<String>, file: StaticString = #filePath) throws {
    let source = URL(fileURLWithPath: "\(file)", isDirectory: false)
    let folder = source.deletingLastPathComponent().appendingPathComponent("__Snapshots__")
        .appendingPathComponent(source.deletingPathExtension().lastPathComponent)
    let images = try FileManager.default.contentsOfDirectory(atPath: folder.path).filter { $0.hasSuffix(".png") }
    let leftOver = Set(images).subtracting(compared).sorted()
    #expect(leftOver.isEmpty, "\(folder.path) holds images no snapshot compares: delete \(leftOver)")
}
