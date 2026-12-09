// swift-tools-version: 6.2
// DesignSystem is what every screen draws with (RFC 6.5): the tokens generated from schema/design and the components
// built on them. Feature modules take their colours, fonts, spacing and sizes from here, never as literals. It reads
// CoreClient's types where a component draws one the core decides, such as a message's status. Catalogue/ holds the
// catalogue app and its snapshot tests, which ios/catalogue.yml builds: they need an app's window to draw Liquid Glass.
import PackageDescription

let package = Package(
    name: "DesignSystem",
    platforms: [.iOS(.v26)],
    products: [.library(name: "DesignSystem", targets: ["DesignSystem"])],
    dependencies: [.package(path: "../CoreClient")],
    targets: [
        .target(
            name: "DesignSystem", dependencies: ["CoreClient"], resources: [.process("Resources")],
            swiftSettings: [.defaultIsolation(MainActor.self)]),
        .testTarget(name: "DesignSystemTests", dependencies: ["DesignSystem"]),
    ]
)
