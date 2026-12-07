import CoreClient
import Foundation
import Security
import Testing

@testable import Platform

/// DeviceHost over the real keychain, hosted by KeychainHostApp. Each test starts and ends with no item, so a run that
/// stopped half way leaves nothing for the next.
@Suite(.serialized)
struct DeviceHostKeychainTests {
    private let host = DeviceHost()
    private let read = ReadSecretRequest(secret: .sessionToken)
    private let delete = DeleteSecretRequest(secret: .sessionToken)

    @Test func aSecretIsWrittenReadReplacedAndDeleted() throws {
        try host.deleteSecret(delete)
        defer { try? host.deleteSecret(delete) }

        try host.writeSecret(WriteSecretRequest(secret: .sessionToken, value: "first"))
        #expect(try host.readSecret(read) == .found(.init(value: "first")))
        try host.writeSecret(WriteSecretRequest(secret: .sessionToken, value: "second"))
        #expect(try host.readSecret(read) == .found(.init(value: "second")))
        try host.deleteSecret(delete)
        #expect(try host.readSecret(read) == .missing)
    }

    @Test func noItemReadsAsMissingAndDeletesWithoutError() throws {
        try host.deleteSecret(delete)

        #expect(try host.readSecret(read) == .missing)
        try host.deleteSecret(delete)
    }

    @Test func theItemIsReadableAfterFirstUnlockOnThisDeviceOnly() throws {
        try host.deleteSecret(delete)
        defer { try? host.deleteSecret(delete) }
        try host.writeSecret(WriteSecretRequest(secret: .sessionToken, value: "first"))

        var query = DeviceHost.makeQuery(for: .sessionToken)
        query[kSecReturnAttributes as String] = true
        var result: CFTypeRef?
        #expect(SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess)
        let attributes = try #require(result as? [String: Any])
        let accessible = try #require(attributes[kSecAttrAccessible as String] as? String)
        #expect(accessible == kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String)
    }
}
