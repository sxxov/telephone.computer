// swift-tools-version: 6.2
// Media turns what the user picked or recorded into a file the chat accepts (RFC 6.2): a photo, a video, a recording
// or a document, with its size, dimensions, duration, waveform and thumbnail, encoded by the platform's own codecs.
// Every attach point calls it, so no screen codes media. It writes only into a directory of its own inside the data
// directory it is given, and the app clears that directory at launch, so a prepared file outlives no restart.
import PackageDescription

let package = Package(
    name: "Media",
    platforms: [.iOS(.v26)],
    products: [.library(name: "Media", targets: ["Media"])],
    dependencies: [.package(path: "../CoreClient")],
    targets: [
        .target(name: "Media", dependencies: ["CoreClient"]),
        .testTarget(name: "MediaTests", dependencies: ["Media", "CoreClient"], resources: [.copy("Fixtures")]),
    ]
)
