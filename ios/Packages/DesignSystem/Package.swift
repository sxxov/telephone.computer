// swift-tools-version: 6.2
// DesignSystem is what every screen draws with (RFC 6.5): the tokens generated from schema/design and the components
// built on them. Feature modules take their colours, fonts, spacing and sizes from here, never as literals.
import PackageDescription

let package = Package(
    name: "DesignSystem",
    platforms: [.iOS(.v26)],
    products: [.library(name: "DesignSystem", targets: ["DesignSystem"])],
    targets: [
        .target(name: "DesignSystem", swiftSettings: [.defaultIsolation(MainActor.self)]),
    ]
)
