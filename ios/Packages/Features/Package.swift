// swift-tools-version: 6.2
// Features holds a module per area of the app, in a folder of the area's name (RFC 6.2): its screens and their view
// models. A feature reads and commands the core through CoreClient's CoreAPI, and draws with DesignSystem; it cannot
// import the bound core, so a screen never starts machinery. ios/.swiftlint.yml bans literal colours, fonts, spacing,
// the system's semantic styles and platform checks here.
import PackageDescription

let areas = ["Chats", "Conversation", "Linking", "SignIn"]

let package = Package(
    name: "Features",
    platforms: [.iOS(.v26)],
    products: [.library(name: "Features", targets: areas)],
    dependencies: [.package(path: "../CoreClient"), .package(path: "../DesignSystem")],
    targets: areas.map { area in
        .target(
            name: area,
            dependencies: ["CoreClient", "DesignSystem"],
            path: area,
            swiftSettings: [.defaultIsolation(MainActor.self)],
        )
    } + [
        .testTarget(name: "ChatsTests", dependencies: ["Chats", "CoreClient", "DesignSystem"]),
        .testTarget(name: "ConversationTests", dependencies: ["Conversation", "CoreClient", "DesignSystem"]),
        .testTarget(name: "LinkingTests", dependencies: ["Linking", "CoreClient"]),
        .testTarget(name: "SignInTests", dependencies: ["SignIn", "CoreClient"]),
    ]
)
