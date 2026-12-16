// swift-tools-version: 6.2
// CoreBinding is CoreClient's transport over the bound Go core: Core.xcframework, which `mise run build:core:ios`
// writes into .build/core. The app and the Notification Service Extension both link the core, so they share this.
import PackageDescription

// A journey build links the replay build's core instead (proposal 0045), which `mise run build:core:ios-replay` writes
// into .build/core-replay: only the journey tasks set TELEPHONE_CORE=replay, so every other build links .build/core.
let core = Context.environment["TELEPHONE_CORE"] == "replay" ? "core-replay" : "core"

let package = Package(
    name: "CoreBinding",
    platforms: [.iOS(.v26)],
    products: [.library(name: "CoreBinding", targets: ["CoreBinding"])],
    dependencies: [.package(path: "../CoreClient")],
    targets: [
        .binaryTarget(name: "Core", path: "../../../.build/\(core)/Core.xcframework"),
        // Go's resolver in the bound core calls libresolv, which a static Go archive leaves to the final link, so
        // whatever links the core through this package links libresolv too.
        .target(
            name: "CoreBinding", dependencies: ["Core", "CoreClient"], linkerSettings: [.linkedLibrary("resolv")]),
        .testTarget(name: "CoreBindingTests", dependencies: ["CoreBinding", "CoreClient"]),
    ]
)
