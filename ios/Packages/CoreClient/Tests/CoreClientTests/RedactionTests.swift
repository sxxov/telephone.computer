import Foundation
import Testing

@testable import CoreClient

struct RedactionTests {
    /// Only a field declared NONE prints. A secret such as the session token, raw content or a key reads [redacted] in
    /// interpolation, String(reflecting:) and dump, in its own message and in one that holds it.
    @Test func onlyFieldsDeclaredNonePrint() {
        let sentinel = "sentinel-6f1c"
        let session = "session-sentinel-2b8e"
        let key = "key-sentinel-91d"
        let values: [Any] = [
            WriteSecretRequest(secret: .sessionToken, value: session),
            SubmitLinkStepRequest(linkKey: key, stepKey: "s", inputs: [LinkInput(id: "code", value: sentinel)]),
            ReadSecretResponse.found(.init(value: session)),
            SendRequest(chatKey: key, text: sentinel),
            Route.conversation(.init(chatKey: key)),
        ]
        for value in values {
            var dumped = ""
            dump(value, to: &dumped)
            for printed in ["\(value)", String(reflecting: value), dumped] {
                let leaked = [sentinel, session, key].contains { printed.contains($0) }
                #expect(!leaked && printed.contains("[redacted]"), "\(printed)")
            }
        }
    }
}
