import CoreClient
import Foundation
import Security

/// DeviceHost answers the core's calls to the phone: secrets in the keychain, and the device's time zone. Each secret
/// is a generic password in the app's default access group, AfterFirstUnlockThisDeviceOnly, so the core reads it in
/// the background while the phone is locked and no backup or other device holds it (C102).
public struct DeviceHost: PlatformHost {
    /// KeychainError is a keychain call that failed. It names the status alone, never the value read or written.
    public enum KeychainError: Error, Equatable {
        case status(OSStatus)
        case undecodable
    }

    /// CopyMatching is SecItemCopyMatching, or a test's stand-in that answers another status.
    typealias CopyMatching = @Sendable (CFDictionary, UnsafeMutablePointer<CFTypeRef?>) -> OSStatus

    private static let service = "computer.telephone.core"

    private let copyMatching: CopyMatching

    public init() {
        self.init(copyMatching: { SecItemCopyMatching($0, $1) })
    }

    init(copyMatching: @escaping CopyMatching) {
        self.copyMatching = copyMatching
    }

    /// readSecret answers Missing only when the keychain holds no such item. Every other failure, a keychain locked
    /// before the first unlock (errSecInteractionNotAllowed) among them, fails the call: Missing means signed out.
    public func readSecret(_ request: ReadSecretRequest) throws -> ReadSecretResponse {
        var query = Self.makeQuery(for: request.secret)
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = copyMatching(query as CFDictionary, &result)
        switch status {
        case errSecItemNotFound:
            return .missing
        case errSecSuccess:
            guard let data = result as? Data, let value = String(data: data, encoding: .utf8) else {
                throw KeychainError.undecodable
            }
            return .found(.init(value: value))
        default:
            throw KeychainError.status(status)
        }
    }

    public func writeSecret(_ request: WriteSecretRequest) throws {
        let query = Self.makeQuery(for: request.secret)
        let attributes: [String: Any] = [
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
            kSecValueData as String: Data(request.value.utf8),
        ]
        var status = SecItemAdd(query.merging(attributes) { _, new in new } as CFDictionary, nil)
        if status == errSecDuplicateItem {
            status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        }
        guard status == errSecSuccess else { throw KeychainError.status(status) }
    }

    public func deleteSecret(_ request: DeleteSecretRequest) throws {
        let status = SecItemDelete(Self.makeQuery(for: request.secret) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw KeychainError.status(status) }
    }

    public func readTimeZone() throws -> ReadTimeZoneResponse {
        ReadTimeZoneResponse(name: TimeZone.current.identifier)
    }

    // This host states no background deadline, so the core's own bound stands, as for an OS that states none.
    public func readBackgroundDeadline() throws -> ReadBackgroundDeadlineResponse {
        ReadBackgroundDeadlineResponse()
    }

    // This host draws no notification, and answers rather than refuses, so the core's notify pass never fails on it.
    public func postNotifications(_ request: PostNotificationsRequest) throws {}

    public func removeNotifications(_ request: RemoveNotificationsRequest) throws {}

    /// makeQuery names a secret's one keychain item.
    static func makeQuery(for secret: Secret) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: String(secret.rawValue),
        ]
    }
}
