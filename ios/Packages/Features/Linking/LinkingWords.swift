/// LinkingWords holds what the link screens say, every network alike: each network's own words are its connector's (the
/// flow's name and detail, a step's fields and a failure's message), so no screen names a network but by the name its
/// connector gives. The note and "Open my chats" are approved lines (NF-2, FR-1); the rest are the linking feature's
/// Copy.
enum LinkingWords {
    static let networksTitle = "Link a Chat App"
    static let networksSubtitle = "Pick an app you chat on. Its chats then show up in one list."
    static let stayOnPhone = "Your linked accounts stay on this phone."
    static let networksFailed = "Couldn't list the apps to link."
    static let tryAgain = "Try again"
    static let next = "Continue"
    static let countryCode = "Country code"
    static let defaultDialCode = "+60"
    static let codeTitle = "Enter This Code"
    static let copyCode = "Copy code"
    static let newCode = "Get a new code"
    static let startAgain = "Start again"
    static let stopped = "This link was stopped."
    static let unreachable = "Something on this phone stopped answering. Try again."
    static let completeSubtitle = "Your chats start arriving in a moment."
    static let openChats = "Open my chats"

    static func makeLinkTitle(_ network: String) -> String { "Link \(network)" }

    static func makeAsking(_ network: String) -> String { "Asking \(network) for a code. This takes up to a minute." }

    static func makeCodeSubtitle(_ network: String) -> String {
        "In \(network) on your phone, link a device with a phone number, and type this code."
    }

    static func makeCodeWaiting(_ network: String) -> String {
        "Waiting for \(network). This moves on as soon as the link goes through."
    }

    static func makeFailedTitle(_ network: String) -> String { "Couldn't Link \(network)" }

    static func makeFallback(_ network: String) -> String {
        "You can keep using the \(network) app on your phone as before."
    }

    static func makeUnsupported(_ network: String) -> String {
        "This version can't show \(network)'s next step yet."
    }

    static func makeCompleteTitle(_ network: String) -> String { "\(network) Linked" }
}
