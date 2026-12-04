import Foundation
import Testing

@testable import CoreClient

struct RouteTests {
    @Test func routesRoundTripThroughDeepLinks() throws {
        let conversation = Route.conversation(.init(chatKey: "a b/c"))
        #expect(conversation.deepLink == "/chats/a%20b%2Fc")
        #expect(Route(deepLink: conversation.deepLink) == conversation)
        #expect(Route(deepLink: "/chats") == .chats)
        #expect(Route(deepLink: "/settings") == nil)
        var reader = ProtoReader(Route.chats.encoded())
        #expect(try Route(proto: &reader) == .chats)
    }

    @Test func deepLinkSegmentsEscapeAsTheGoldenSays() throws {
        for (hex, escaped) in try Golden.readPairs("deeplinks.txt") {
            let segment = try #require(String(bytes: Golden.decodeHex(hex), encoding: .utf8))
            #expect(DeepLink.escape(segment) == escaped)
            #expect(DeepLink.segments("/x/" + escaped) == ["x", segment])
        }
    }
}
