// swift-tools-version: 6.2
// CoreClient is the app's client of the core API: its types, client, fake and route table, all generated from schema/
// into Sources/CoreClient/gen by tools/cmd/codegen. Nothing here imports a protobuf runtime.
import PackageDescription

let package = Package(
    name: "CoreClient",
    platforms: [.iOS(.v26), .macOS(.v26)],
    products: [.library(name: "CoreClient", targets: ["CoreClient"])],
    targets: [
        .target(name: "CoreClient"),
        .testTarget(name: "CoreClientTests", dependencies: ["CoreClient"]),
    ]
)
