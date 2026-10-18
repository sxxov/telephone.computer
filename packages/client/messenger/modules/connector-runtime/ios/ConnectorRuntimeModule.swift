import ConnectorRuntime
import ExpoModulesCore
import Foundation
import LocalAuthentication
import Security
import UIKit

public class ConnectorRuntimeModule: Module {
  private struct RuntimeIdentity: Decodable {
    let version: Int
    let network: String
    let connectionId: String
    let generation: String
  }
  private final class ChangeSink: NSObject, MobileLocalChangeSinkProtocol {
    let receive: (String, String, String) -> Void
    let event: (String, String) -> Void
    init(receive: @escaping (String, String, String) -> Void, event: @escaping (String, String) -> Void) {
      self.receive = receive
      self.event = event
    }
    func onLocalChange(_ network: String?, connectionID: String?, generation: String?) {
      guard let network, let connectionID, let generation else { return }
      receive(network, connectionID, generation)
    }
    // A generated bridge event from Go: its name and encoded payload.
    func onNativeEvent(_ name: String?, payload: String?) {
      guard let name, let payload, ConnectorRuntimeModule.nativeEvents.contains(name) else { return }
      event(name, payload)
    }
  }
  private static let nativeEvents: Set<String> = ["onSyncStatusChange", "onSetupStatusChange", "onMetaLoginStep", "onMediaChange"]
  private enum RuntimeState { case opening, active, closing }
  private final class RuntimeSlot {
    var state: RuntimeState = .opening
    var runtime: MobileRuntime?
    var identity: RuntimeIdentity?
    var sink: ChangeSink?
    var changeScheduled = false
  }
  private var runtimes: [String: RuntimeSlot] = [:]
  private let runtimeQueue = DispatchQueue(label: "computer.telephone.connector.runtime")

  public func definition() -> ModuleDefinition {
    Name("ConnectorRuntime")

    // The copies of attachments made for the system's viewers do not outlive the run that made them (NU-08).
    OnCreate {
      AttachmentFilesPlatform.clearCopies()
    }
    // onPairingGuideChange is Android's guide window; iOS never sends it, and the app listens on both.
    Events("onLocalChange", "onReadModelChange", "onSyncStatusChange", "onSetupStatusChange", "onMetaLoginStep", "onMediaChange", "onPairingGuideChange")

    Function("version") {
      MobileVersion()
    }

    AsyncFunction("open") { (network: String) async throws -> String in
      guard await MainActor.run(body: { UIApplication.shared.isProtectedDataAvailable }) else {
        throw NSError(
          domain: "ConnectorRuntime", code: 2,
          userInfo: [NSLocalizedDescriptionKey: "Protected storage is unavailable"])
      }
      let reservation = try self.runtimeQueue.sync { () throws -> (RuntimeSlot, String?) in
        guard ["whatsapp", "facebook_messenger", "instagram"].contains(network) else {
          throw NSError(domain: "ConnectorRuntime", code: 1, userInfo: [NSLocalizedDescriptionKey: "Unsupported source network"])
        }
        if let existing = self.runtimes[network] {
          if existing.state == .active, let runtime = existing.runtime {
            return (existing, runtime.identity())
          }
          guard existing.state == .closing, existing.runtime?.closeComplete() == true else {
            throw NSError(domain: "ConnectorRuntime", code: 6, userInfo: [NSLocalizedDescriptionKey: "Local connector is opening or closing"])
          }
          self.runtimes.removeValue(forKey: network)
        }
        let slot = RuntimeSlot()
        self.runtimes[network] = slot
        return (slot, nil)
      }
      if let identity = reservation.1 { return identity }
      let slot = reservation.0
      do {
        let support = FileManager.default.urls(
          for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let directory = support.appendingPathComponent("connector", isDirectory: true)
        try FileManager.default.createDirectory(
          at: directory,
          withIntermediateDirectories: true,
          attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
        )
        let path = directory.appendingPathComponent("\(network).sqlite3")
        if !FileManager.default.fileExists(atPath: path.path) {
          guard
            FileManager.default.createFile(
              atPath: path.path,
              contents: nil,
              attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
            )
          else {
            throw NSError(
              domain: "ConnectorRuntime", code: 3,
              userInfo: [NSLocalizedDescriptionKey: "Cannot create protected connector database"])
          }
        }
        try FileManager.default.setAttributes(
          [
            .protectionKey: FileProtectionType.completeUntilFirstUserAuthentication,
            .posixPermissions: 0o600,
          ],
          ofItemAtPath: path.path
        )
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var directoryURL = directory
        try directoryURL.setResourceValues(values)

        var nativeError: NSError?
        guard let runtime = MobileOpen(network, path.path, &nativeError) else {
          throw nativeError
            ?? NSError(
              domain: "ConnectorRuntime", code: 4,
              userInfo: [NSLocalizedDescriptionKey: "Cannot start local connector"])
        }
        let closing = self.runtimeQueue.sync {
          slot.runtime = runtime
          if slot.state == .closing { return true }
          slot.state = .active
          return false
        }
        if closing {
          defer { self.retireClosedRuntime(network, slot, runtime) }
          try runtime.close()
          throw NSError(domain: "ConnectorRuntime", code: 5, userInfo: [NSLocalizedDescriptionKey: "Local connector was closed while opening"])
        }
        do {
          let identity = try JSONDecoder().decode(RuntimeIdentity.self, from: Data(runtime.identity().utf8))
          let sink = ChangeSink(
            receive: { [weak self, weak slot] network, connectionId, generation in
              guard let self, let slot else { return }
              self.queueLocalChange(network, connectionId, generation, slot, runtime)
            },
            event: { [weak self] name, payload in
              DispatchQueue.main.async { self?.sendEvent(name, ["change": payload]) }
            })
          self.runtimeQueue.sync { slot.identity = identity; slot.sink = sink }
          runtime.setLocalChangeSink(sink)
          // The Instagram and Messenger sign-in window's cookies go from here to Go, never to JavaScript (NU-13).
          runtime.setCookieSource(MetaLoginCookies.shared)
        } catch {
          self.runtimeQueue.sync { slot.state = .closing }
          defer { self.retireClosedRuntime(network, slot, runtime) }
          try runtime.close()
          throw error
        }
        return runtime.identity()
      } catch {
        self.runtimeQueue.sync {
          if self.runtimes[network] === slot && slot.runtime == nil {
            self.runtimes.removeValue(forKey: network)
          }
        }
        throw error
      }
    }

    AsyncFunction("close") { (network: String) async throws in
      let closing = self.runtimeQueue.sync { () -> (RuntimeSlot, MobileRuntime?)? in
        guard let slot = self.runtimes[network] else { return nil }
        slot.state = .closing
        return (slot, slot.runtime)
      }
      guard let closing else { return }
      let slot = closing.0
      guard let runtime = closing.1 else {
        throw NSError(domain: "ConnectorRuntime", code: 6, userInfo: [NSLocalizedDescriptionKey: "Local connector close is pending opening"])
      }
      defer { self.retireClosedRuntime(network, slot, runtime) }
      try runtime.close()
    }

    // The generated bridge: the Go runtime decodes, dispatches and encodes.
    AsyncFunction("call") {
      (network: String, method: String, request: String) async throws -> String in
      let runtime = try self.activeRuntime(network)
      var nativeError: NSError?
      let response = runtime.call(method, request: request, error: &nativeError)
      if let nativeError { throw nativeError }
      return response
    }

    // Generated platform calls (src/native/bridge.ts): answered here, with no
    // connector open, so they take no network.
    AsyncFunction("callPlatform") { (method: String, request: String) async throws -> String in
      switch method {
      case "readDeviceSecurity":
        return ConnectorRuntimeModule.deviceSecurity()
      case "prepareLocalDatabaseDirectory":
        return try LocalDatabaseDirectory.response()
      // The system's permission to show notifications, for the first run's "Get a Nudge" (C132).
      case "readNotificationAuthorization", "requestNotificationAuthorization":
        return try await NotificationAuthorizationPlatform.call(method)
      // An attachment's copy in Quick Look, and removing the copies (NU-08).
      case "openFile", "clearAttachmentCopies":
        return try await AttachmentFilesPlatform.call(method, request)
      // The WhatsApp pairing code in a Live Activity while the person is in WhatsApp (M11).
      case "startPairingGuide", "showPairingCode", "endPairingCode", "openWhatsApp":
        return try await PairingCodePlatform.call(method, request)
      default:
        throw NSError(domain: "ConnectorRuntime", code: 8, userInfo: [NSLocalizedDescriptionKey: "Unsupported platform call"])
      }
    }

    AsyncFunction("readEvents") {
      (
        network: String, connectionId: String, generation: String, accountId: String, after: String,
        limit: Int
      ) async throws -> String in
      let runtime = try self.activeRuntime(network)
      var nativeError: NSError?
      let page = runtime.readEvents(
        connectionId, generation: generation, accountID: accountId, after: after, limit: limit,
        error: &nativeError)
      if let nativeError {
        throw nativeError
      }
      return page
    }

    AsyncFunction("readRecentEvents") {
      (
        network: String, connectionId: String, generation: String, accountId: String,
        before: String, limit: Int
      ) async throws -> String in
      let runtime = try self.activeRuntime(network)
      var nativeError: NSError?
      let page = runtime.readRecentEvents(
        connectionId, generation: generation, accountID: accountId, before: before,
        limit: limit, error: &nativeError)
      if let nativeError {
        throw nativeError
      }
      return page
    }

    // Starts the Go sync service with the API session this module reads from
    // the keychain, so the session never passes through JavaScript.
    AsyncFunction("startSync") {
      (network: String, origin: String, appVersion: String) async throws in
      let runtime = try self.activeRuntime(network)
      guard let session = ConnectorRuntimeModule.storedSession(origin) else {
        throw NSError(domain: "ConnectorRuntime", code: 7, userInfo: [NSLocalizedDescriptionKey: "No API session is stored"])
      }
      // The installation id the app keeps beside the session (src/data/installation.ts), which the
      // sync service registers the phone with; empty when the app has not made one yet. iOS gives
      // the app no model name, so it sends none, as before.
      let config: [String: String] = [
        "origin": origin, "appVersion": appVersion, "timezone": TimeZone.current.identifier, "session": session,
        "installation": ConnectorRuntimeModule.storedItem("telephone-computer_installation-id_v1") ?? "",
      ]
      let encoded = try JSONSerialization.data(withJSONObject: config)
      try runtime.startSync(String(decoding: encoded, as: UTF8.self))
    }

    AsyncFunction("stopSync") { (network: String) async throws in
      let runtime = try self.activeRuntime(network)
      runtime.stopSync()
    }

    AsyncFunction("listLinkedAccounts") {
      (
        network: String, connectionId: String, generation: String,
        afterAccountId: String, limit: Int
      ) async throws -> String in
      let runtime = try self.activeRuntime(network)
      var nativeError: NSError?
      let page = runtime.listLinkedAccounts(
        connectionId, generation: generation, afterAccountID: afterAccountId,
        limit: limit, error: &nativeError)
      if let nativeError {
        throw nativeError
      }
      return page
    }

    AsyncFunction("startWhatsAppPhoneLogin") {
      (connectionId: String, generation: String) async throws -> String in
      let runtime = try self.activeRuntime("whatsapp")
      var nativeError: NSError?
      let status = runtime.startWhatsAppPhoneLogin(
        connectionId, generation: generation, error: &nativeError)
      if let nativeError { throw nativeError }
      return status
    }

    AsyncFunction("nextWhatsAppPhoneLoginStep") {
      (connectionId: String, generation: String, attemptId: String) async throws -> String in
      let runtime = try self.activeRuntime("whatsapp")
      var nativeError: NSError?
      let status = runtime.nextWhatsAppPhoneLoginStep(
        connectionId, generation: generation, attemptID: attemptId, error: &nativeError)
      if let nativeError { throw nativeError }
      return status
    }

    AsyncFunction("submitWhatsAppPhoneNumber") {
      (connectionId: String, generation: String, attemptId: String, phoneNumber: String)
        async throws in
      let runtime = try self.activeRuntime("whatsapp")
      try runtime.submitWhatsAppPhoneNumber(
        connectionId, generation: generation, attemptID: attemptId, phoneNumber: phoneNumber)
    }

    AsyncFunction("cancelWhatsAppPhoneLogin") {
      (connectionId: String, generation: String, attemptId: String) async throws in
      let runtime = try self.activeRuntime("whatsapp")
      try runtime.cancelWhatsAppPhoneLogin(
        connectionId, generation: generation, attemptID: attemptId)
    }

  }

  // Whether this phone has a passcode. Without one, data protection classes
  // have no passcode-derived key, so the app warns (C102). Only a definite
  // "no passcode" answer counts; any other failure is not a warning.
  private static func deviceSecurity() -> String {
    var failure: NSError?
    let canAuthenticate = LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: &failure)
    let noPasscode =
      !canAuthenticate && failure?.domain == LAError.errorDomain
      && failure?.code == LAError.Code.passcodeNotSet.rawValue
    return noPasscode ? #"{"passcodeSet":false}"# : #"{"passcodeSet":true}"#
  }

  // The session cookies the app keeps with expo-secure-store for this API
  // origin (src/auth/session.ts): one keychain item, readable after the first
  // unlock, so background work can read it too.
  private static func storedSession(_ origin: String) -> String? {
    guard let url = URL(string: origin), let host = url.host else { return nil }
    let named = url.port.map { "\(host):\($0)" } ?? host
    let allowed = Set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._-")
    return storedItem("telephone-computer_session_" + String(named.map { allowed.contains($0) ? $0 : "_" }))
  }

  // One item the app keeps with expo-secure-store under `key`, or nil.
  private static func storedItem(_ key: String) -> String? {
    let account = Data(key.utf8)
    for service in ["app:no-auth", "app"] {
      let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: service,
        kSecAttrGeneric as String: account,
        kSecAttrAccount as String: account,
        kSecMatchLimit as String: kSecMatchLimitOne,
        kSecReturnData as String: kCFBooleanTrue as Any,
      ]
      var item: CFTypeRef?
      if SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data {
        return String(decoding: data, as: UTF8.self)
      }
    }
    return nil
  }

  private func activeRuntime(_ network: String) throws -> MobileRuntime {
    return try runtimeQueue.sync {
      guard let slot = runtimes[network], slot.state == .active, let runtime = slot.runtime else {
        throw NSError(domain: "ConnectorRuntime", code: 5, userInfo: [NSLocalizedDescriptionKey: "Local connector is closed, opening or closing"])
      }
      return runtime
    }
  }

  private func retireClosedRuntime(_ network: String, _ slot: RuntimeSlot, _ runtime: MobileRuntime) {
    guard runtime.closeComplete() else { return }
    runtimeQueue.sync {
      if runtimes[network] === slot && slot.state == .closing {
        runtimes.removeValue(forKey: network)
      }
    }
  }

  private func queueLocalChange(_ network: String, _ connectionId: String, _ generation: String, _ slot: RuntimeSlot, _ runtime: MobileRuntime) {
    let schedule = runtimeQueue.sync {
      guard runtimes[network] === slot, slot.state == .active, slot.runtime === runtime,
        slot.identity?.network == network, slot.identity?.connectionId == connectionId,
        slot.identity?.generation == generation, !slot.changeScheduled else { return false }
      slot.changeScheduled = true
      return true
    }
    guard schedule else { return }
    DispatchQueue.main.async { [weak self, weak slot] in
      guard let self, let slot else { return }
      let deliver = self.runtimeQueue.sync {
        slot.changeScheduled = false
        return self.runtimes[network] === slot && slot.state == .active && slot.runtime === runtime &&
          slot.identity?.generation == generation && slot.identity?.connectionId == connectionId
      }
      guard deliver else { return }
      self.sendEvent("onLocalChange", ["version": 1, "network": network, "connectionId": connectionId, "generation": generation])
      // Go coalesces changed chats until this take; chats left over wake the sink again.
      var nativeError: NSError?
      let change = runtime.takeLocalChange(connectionId, generation: generation, error: &nativeError)
      if nativeError == nil && !change.isEmpty { self.sendEvent("onReadModelChange", ["change": change]) }
    }
  }
}
