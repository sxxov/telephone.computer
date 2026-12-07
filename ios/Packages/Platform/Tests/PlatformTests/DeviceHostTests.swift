import CoreClient
import Security
import Testing

@testable import Platform

/// DeviceHost over a keychain that answers a status the test chooses. The real keychain's round trip runs in
/// HostedTests' bundle, which a signed app hosts.
struct DeviceHostTests {
    @Test(arguments: [errSecInteractionNotAllowed, errSecNotAvailable, errSecAuthFailed])
    func aKeychainThatCannotBeReadFailsTheReadRatherThanAnsweringMissing(status: OSStatus) {
        let host = DeviceHost(copyMatching: { _, _ in status })
        #expect(throws: DeviceHost.KeychainError.status(status)) {
            try host.readSecret(ReadSecretRequest(secret: .sessionToken))
        }
    }

    @Test func aKeychainWithNoSuchItemAnswersMissing() throws {
        let host = DeviceHost(copyMatching: { _, _ in errSecItemNotFound })
        #expect(try host.readSecret(ReadSecretRequest(secret: .sessionToken)) == .missing)
    }
}
