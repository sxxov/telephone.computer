import ConnectorRuntime
import ExpoModulesCore
import Foundation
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
    init(receive: @escaping (String, String, String) -> Void) { self.receive = receive }
    func onLocalChange(_ network: String?, connectionID: String?, generation: String?) {
      guard let network, let connectionID, let generation else { return }
      receive(network, connectionID, generation)
    }
  }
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
    Events("onLocalChange", "onReadModelChange")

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
          let sink = ChangeSink { [weak self, weak slot] network, connectionId, generation in
            guard let self, let slot else { return }
            self.queueLocalChange(network, connectionId, generation, slot, runtime)
          }
          self.runtimeQueue.sync { slot.identity = identity; slot.sink = sink }
          runtime.setLocalChangeSink(sink)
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

    AsyncFunction("sendLocalMessage") {
      (connectionId: String, generation: String, command: String) async throws -> String in
      let runtime = try self.activeRuntime("whatsapp")
      var nativeError: NSError?
      let result = runtime.sendLocalMessage(connectionId, generation: generation, encodedCommand: command, error: &nativeError)
      if let nativeError { throw nativeError }
      return result
    }

    AsyncFunction("readLocalSendStatus") {
      (connectionId: String, generation: String, chat: String, commandId: String) async throws -> String in
      let runtime = try self.activeRuntime("whatsapp")
      var nativeError: NSError?
      let result = runtime.readLocalSendStatus(connectionId, generation: generation, encodedChat: chat, commandID: commandId, error: &nativeError)
      if let nativeError { throw nativeError }
      return result
    }

    AsyncFunction("readLocalSendStatuses") {
      (connectionId: String, generation: String, chat: String, cursor: String, limit: Int) async throws -> String in
      let runtime = try self.activeRuntime("whatsapp")
      var nativeError: NSError?
      let result = runtime.readLocalSendStatuses(connectionId, generation: generation, encodedChat: chat, encodedCursor: cursor, limit: limit, error: &nativeError)
      if let nativeError { throw nativeError }
      return result
    }

    AsyncFunction("readLocalReplyTarget") {
      (connectionId: String, generation: String, source: String) async throws -> String in
      let runtime = try self.activeRuntime("whatsapp")
      var nativeError: NSError?
      let result = runtime.readLocalReplyTarget(connectionId, generation: generation, encodedSource: source, error: &nativeError)
      if let nativeError { throw nativeError }
      return result
    }

    AsyncFunction("readLocalContext") {
      (network: String, connectionId: String, generation: String, accountId: String, query: String) async throws -> String in
      let runtime = try self.activeRuntime(network)
      var nativeError: NSError?
      let result = runtime.readLocalContext(connectionId, generation: generation, accountID: accountId, encodedQuery: query, error: &nativeError)
      if let nativeError { throw nativeError }
      return result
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

    AsyncFunction("readWhatsAppPreparationLink") {
      (connectionId: String, generation: String, accountId: String) async throws -> String in
      let runtime = try self.activeRuntime("whatsapp")
      var nativeError: NSError?
      let result = runtime.readWhatsAppPreparationLink(connectionId, generation: generation, accountID: accountId, error: &nativeError)
      if let nativeError { throw nativeError }
      return result
    }

    AsyncFunction("preparePaidChatWindow") {
      (connectionId: String, generation: String, scope: String, expectedAfterSequence: String) async throws -> String in
      let runtime = try self.activeRuntime("whatsapp")
      var nativeError: NSError?
      let result = runtime.preparePaidChatWindow(connectionId, generation: generation, encodedScope: scope, expectedAfterSequence: expectedAfterSequence, error: &nativeError)
      if let nativeError { throw nativeError }
      return result
    }

    AsyncFunction("readPaidChatUpload") {
      (connectionId: String, generation: String, scope: String, windowId: String, subsetAfter: String, transport: String) async throws -> String in
      let runtime = try self.activeRuntime("whatsapp")
      var nativeError: NSError?
      let result = runtime.readPaidChatUpload(connectionId, generation: generation, encodedScope: scope, windowID: windowId, subsetAfter: subsetAfter, encodedTransport: transport, error: &nativeError)
      if let nativeError { throw nativeError }
      return result
    }

    AsyncFunction("readSavedPaidChatUpload") {
      (connectionId: String, generation: String, controlOrigin: String, actorId: String, installationId: String, batchId: String) async throws -> String in
      let runtime = try self.activeRuntime("whatsapp")
      var nativeError: NSError?
      let result = runtime.readSavedPaidChatUpload(connectionId, generation: generation, controlOrigin: controlOrigin, actorID: actorId, installationID: installationId, batchID: batchId, error: &nativeError)
      if let nativeError { throw nativeError }
      return result
    }

    AsyncFunction("recordPaidChatUploadResult") {
      (connectionId: String, generation: String, scope: String, batchId: String, bodySha256: String, transport: String, result: String) async throws in
      let runtime = try self.activeRuntime("whatsapp")
      try runtime.recordPaidChatUploadResult(connectionId, generation: generation, encodedScope: scope, batchID: batchId, bodySHA256: bodySha256, encodedTransport: transport, encodedResult: result)
    }

    AsyncFunction("listPendingPaidChatTerminals") {
      (connectionId: String, generation: String, controlOrigin: String, actorId: String, installationId: String, afterBatchId: String, limit: Int) async throws -> String in
      let runtime = try self.activeRuntime("whatsapp")
      var nativeError: NSError?
      let result = runtime.listPendingPaidChatTerminals(connectionId, generation: generation, controlOrigin: controlOrigin, actorID: actorId, installationID: installationId, afterBatchID: afterBatchId, limit: limit, error: &nativeError)
      if let nativeError { throw nativeError }
      return result
    }

    AsyncFunction("recordPaidChatTerminal") {
      (connectionId: String, generation: String, controlOrigin: String, actorId: String, installationId: String, lookup: String, terminal: String) async throws in
      let runtime = try self.activeRuntime("whatsapp")
      try runtime.recordPaidChatTerminal(connectionId, generation: generation, controlOrigin: controlOrigin, actorID: actorId, installationID: installationId, encodedLookup: lookup, encodedTerminal: terminal)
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

    AsyncFunction("startMetaLogin") {
      (network: String, connectionId: String, generation: String) async throws -> String in
      let runtime = try self.metaRuntime(network)
      var nativeError: NSError?
      let status = runtime.startMetaLogin(
        connectionId, generation: generation, error: &nativeError)
      if let nativeError { throw nativeError }
      return status
    }

    AsyncFunction("readMetaLoginStep") {
      (
        network: String, connectionId: String, generation: String, attemptId: String
      ) async throws -> String in
      let runtime = try self.metaRuntime(network)
      var nativeError: NSError?
      let status = runtime.readMetaLoginStep(
        connectionId, generation: generation, attemptID: attemptId, error: &nativeError)
      if let nativeError { throw nativeError }
      return status
    }

    AsyncFunction("submitMetaLoginStep") {
      (network: String, submission: String) async throws in
      let runtime = try self.metaRuntime(network)
      try runtime.submitMetaLoginStep(submission)
    }

    AsyncFunction("cancelMetaLogin") {
      (
        network: String, connectionId: String, generation: String, attemptId: String
      ) async throws -> String in
      let runtime = try self.metaRuntime(network)
      var nativeError: NSError?
      let status = runtime.cancelMetaLogin(
        connectionId, generation: generation, attemptID: attemptId, error: &nativeError)
      if let nativeError { throw nativeError }
      return status
    }

  }

  private func metaRuntime(_ network: String) throws -> MobileRuntime {
    guard network == "instagram" || network == "facebook_messenger" else {
      throw NSError(
        domain: "ConnectorRuntime", code: 1,
        userInfo: [
          NSLocalizedDescriptionKey: "Meta login requires an Instagram or Messenger connector"
        ])
    }
    return try activeRuntime(network)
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
