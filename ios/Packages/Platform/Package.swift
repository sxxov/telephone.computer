// swift-tools-version: 6.2
// Platform is the iOS side of the core's lifecycle (RFC 5.6): the order the app's calls reach the core in, the
// platform host that answers the core's calls (DeviceHost) and the data directory the core opens. The app links it,
// and the Notification Service Extension will. It imports CoreClient and never the bound core, so its tests run over
// the generated fakes. DeviceHost's real-keychain tests need a signed app around them, so they run in HostedTests'
// bundle (HostedTests/project.yml), not in this package's runner.
import PackageDescription

let package = Package(
    name: "Platform",
    platforms: [.iOS(.v26)],
    products: [.library(name: "Platform", targets: ["Platform"])],
    dependencies: [.package(path: "../CoreClient")],
    targets: [
        .target(name: "Platform", dependencies: ["CoreClient"]),
        .testTarget(name: "PlatformTests", dependencies: ["Platform", "CoreClient"]),
    ]
)
