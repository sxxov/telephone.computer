import Foundation
import SwiftUI
import Testing
import UIKit

/// The snapshot suites, one after another: each sets the catalogue app's one key window's root controller, and the
/// screens' suite suspends while a screen settles, so a suite running beside another would draw into its window.
@Suite(.serialized) @MainActor enum Snapshots {}

/// An appearance a snapshot is drawn in, by the name its image takes, and the text size it draws at: every board's
/// sample and every screen is drawn in each of `all` (RFC 9.1, L3).
struct Variant {
    let name: String
    let style: UIUserInterfaceStyle
    let text: DynamicTypeSize

    static let all = [
        Variant(name: "light", style: .light, text: .large),
        Variant(name: "dark", style: .dark, text: .large),
        Variant(name: "largestText", style: .light, text: .accessibility5),
    ]

    /// How near a drawing's pixels must be to its image's, one for every snapshot, so no suite loosens its own.
    static let precision: Float = 0.98

    /// The view at the variant's text size, through the environment, which reaches a view before it is measured, where
    /// the traits do not.
    func sized(_ view: some View) -> some View {
        view.environment(\.dynamicTypeSize, text)
    }

    /// Sets the variant's appearance and text size on traits: a snapshot strategy's, or a controller's overrides.
    func apply(to traits: inout some UIMutableTraits) {
        traits.userInterfaceStyle = style
        traits.preferredContentSizeCategory = UIContentSizeCategory(text)
    }

    /// The variant's traits, for a snapshot strategy that takes them.
    var traits: UITraitCollection {
        UITraitCollection { apply(to: &$0) }
    }
}

/// The file name swift-snapshot-testing gives an image, `<testName>.<named>.png`. It turns each run of anything but
/// word characters in either into one hyphen, so each here is words joined by single hyphens, which it keeps as
/// written: a name it would change fails here, rather than its image being reported as left over.
func imageName(_ testName: String, _ named: String) -> String {
    for part in [testName, named] {
        #expect(part.wholeMatch(of: /\w+(-\w+)*/) != nil, "\(part) is not words joined by hyphens: name it so")
    }
    return "\(testName).\(named).png"
}

/// Fails on an image in a suite's folder of images that its run did not compare, so a renamed or removed sample or
/// screen leaves no image behind for the art director to review. compared holds each image's file name, from
/// imageName, and file is the suite's source: swift-snapshot-testing keeps its images in __Snapshots__ beside it, in
/// a folder named as the file is, without its extension.
func expectNoImageLeftOver(compared: Set<String>, file: StaticString = #filePath) throws {
    let source = URL(fileURLWithPath: "\(file)", isDirectory: false)
    let folder = source.deletingLastPathComponent().appendingPathComponent("__Snapshots__")
        .appendingPathComponent(source.deletingPathExtension().lastPathComponent)
    let images = try FileManager.default.contentsOfDirectory(atPath: folder.path).filter { $0.hasSuffix(".png") }
    let leftOver = Set(images).subtracting(compared).sorted()
    #expect(leftOver.isEmpty, "\(folder.path) holds images no snapshot compares: delete \(leftOver)")
}
