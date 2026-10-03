import ConnectorRuntime
import ExpoModulesCore
import Foundation
import UIKit

public class ConnectorRuntimeModule: Module {
  private var runtimes: [String: MobileRuntime] = [:]
  private let runtimeQueue = DispatchQueue(label: "computer.telephone.connector.runtime")

  public func definition() -> ModuleDefinition {
    Name("ConnectorRuntime")

    Function("version") {
      MobileVersion()
    }

    AsyncFunction("open") { (network: String) async throws -> String in
      guard await MainActor.run(body: { UIApplication.shared.isProtectedDataAvailable }) else {
        throw NSError(
          domain: "ConnectorRuntime", code: 2,
          userInfo: [NSLocalizedDescriptionKey: "Protected storage is unavailable"])
      }
      return try self.runtimeQueue.sync {
        guard ["whatsapp", "facebook_messenger", "instagram"].contains(network) else {
          throw NSError(
            domain: "ConnectorRuntime", code: 1,
            userInfo: [NSLocalizedDescriptionKey: "Unsupported source network"])
        }
        if let active = self.runtimes[network] {
          return active.identity()
        }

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
        self.runtimes[network] = runtime
        return runtime.identity()
      }
    }

    AsyncFunction("close") { (network: String) async throws in
      let runtime = self.runtimeQueue.sync {
        self.runtimes.removeValue(forKey: network)
      }
      try runtime?.close()
    }

    AsyncFunction("readLocalContext") {
      (network: String, connectionId: String, generation: String, accountId: String, query: String) async throws -> String in
      try self.runtimeQueue.sync {
        guard let runtime = self.runtimes[network] else {
          throw NSError(domain: "ConnectorRuntime", code: 5, userInfo: [NSLocalizedDescriptionKey: "Local connector is closed"])
        }
        var nativeError: NSError?
        let result = runtime.readLocalContext(connectionId, generation: generation, accountID: accountId, encodedQuery: query, error: &nativeError)
        if let nativeError { throw nativeError }
        return result
      }
    }

    AsyncFunction("readEvents") {
      (
        network: String, connectionId: String, generation: String, accountId: String, after: String,
        limit: Int
      ) async throws -> String in
      try self.runtimeQueue.sync {
        guard let runtime = self.runtimes[network] else {
          throw NSError(
            domain: "ConnectorRuntime", code: 5,
            userInfo: [NSLocalizedDescriptionKey: "Local connector is closed"])
        }
        var nativeError: NSError?
        let page = runtime.readEvents(
          connectionId, generation: generation, accountID: accountId, after: after, limit: limit,
          error: &nativeError)
        if let nativeError {
          throw nativeError
        }
        return page
      }
    }

    AsyncFunction("readRecentEvents") {
      (
        network: String, connectionId: String, generation: String, accountId: String,
        before: String, limit: Int
      ) async throws -> String in
      try self.runtimeQueue.sync {
        guard let runtime = self.runtimes[network] else {
          throw NSError(
            domain: "ConnectorRuntime", code: 5,
            userInfo: [NSLocalizedDescriptionKey: "Local connector is closed"])
        }
        var nativeError: NSError?
        let page = runtime.readRecentEvents(
          connectionId, generation: generation, accountID: accountId, before: before,
          limit: limit, error: &nativeError)
        if let nativeError {
          throw nativeError
        }
        return page
      }
    }

    AsyncFunction("readWhatsAppPreparationLink") {
      (connectionId: String, generation: String, accountId: String) async throws -> String in
      try self.runtimeQueue.sync {
        guard let runtime = self.runtimes["whatsapp"] else {
          throw NSError(domain: "ConnectorRuntime", code: 5, userInfo: [NSLocalizedDescriptionKey: "Local connector is closed"])
        }
        var nativeError: NSError?
        let result = runtime.readWhatsAppPreparationLink(connectionId, generation: generation, accountID: accountId, error: &nativeError)
        if let nativeError { throw nativeError }
        return result
      }
    }

    AsyncFunction("preparePaidChatWindow") {
      (connectionId: String, generation: String, scope: String, expectedAfterSequence: String) async throws -> String in
      try self.runtimeQueue.sync {
        guard let runtime = self.runtimes["whatsapp"] else {
          throw NSError(domain: "ConnectorRuntime", code: 5, userInfo: [NSLocalizedDescriptionKey: "Local connector is closed"])
        }
        var nativeError: NSError?
        let result = runtime.preparePaidChatWindow(connectionId, generation: generation, encodedScope: scope, expectedAfterSequence: expectedAfterSequence, error: &nativeError)
        if let nativeError { throw nativeError }
        return result
      }
    }

    AsyncFunction("readPaidChatUpload") {
      (connectionId: String, generation: String, scope: String, windowId: String, subsetAfter: String, transport: String) async throws -> String in
      let runtime = try self.runtimeQueue.sync {
        guard let runtime = self.runtimes["whatsapp"] else {
          throw NSError(domain: "ConnectorRuntime", code: 5, userInfo: [NSLocalizedDescriptionKey: "Local connector is closed"])
        }
        return runtime
      }
      var nativeError: NSError?
      let result = runtime.readPaidChatUpload(connectionId, generation: generation, encodedScope: scope, windowID: windowId, subsetAfter: subsetAfter, encodedTransport: transport, error: &nativeError)
      if let nativeError { throw nativeError }
      return result
    }

    AsyncFunction("recordPaidChatUploadResult") {
      (connectionId: String, generation: String, scope: String, batchId: String, bodySha256: String, transport: String, result: String) async throws in
      let runtime = try self.runtimeQueue.sync {
        guard let runtime = self.runtimes["whatsapp"] else {
          throw NSError(domain: "ConnectorRuntime", code: 5, userInfo: [NSLocalizedDescriptionKey: "Local connector is closed"])
        }
        return runtime
      }
      try runtime.recordPaidChatUploadResult(connectionId, generation: generation, encodedScope: scope, batchID: batchId, bodySHA256: bodySha256, encodedTransport: transport, encodedResult: result)
    }

    AsyncFunction("listPendingPaidChatTerminals") {
      (connectionId: String, generation: String, controlOrigin: String, actorId: String, installationId: String, afterBatchId: String, limit: Int) async throws -> String in
      let runtime = try self.runtimeQueue.sync {
        guard let runtime = self.runtimes["whatsapp"] else {
          throw NSError(domain: "ConnectorRuntime", code: 5, userInfo: [NSLocalizedDescriptionKey: "Local connector is closed"])
        }
        return runtime
      }
      var nativeError: NSError?
      let result = runtime.listPendingPaidChatTerminals(connectionId, generation: generation, controlOrigin: controlOrigin, actorID: actorId, installationID: installationId, afterBatchID: afterBatchId, limit: limit, error: &nativeError)
      if let nativeError { throw nativeError }
      return result
    }

    AsyncFunction("recordPaidChatTerminal") {
      (connectionId: String, generation: String, controlOrigin: String, actorId: String, installationId: String, lookup: String, terminal: String) async throws in
      let runtime = try self.runtimeQueue.sync {
        guard let runtime = self.runtimes["whatsapp"] else {
          throw NSError(domain: "ConnectorRuntime", code: 5, userInfo: [NSLocalizedDescriptionKey: "Local connector is closed"])
        }
        return runtime
      }
      try runtime.recordPaidChatTerminal(connectionId, generation: generation, controlOrigin: controlOrigin, actorID: actorId, installationID: installationId, encodedLookup: lookup, encodedTerminal: terminal)
    }

    AsyncFunction("listLinkedAccounts") {
      (
        network: String, connectionId: String, generation: String,
        afterAccountId: String, limit: Int
      ) async throws -> String in
      try self.runtimeQueue.sync {
        guard let runtime = self.runtimes[network] else {
          throw NSError(
            domain: "ConnectorRuntime", code: 5,
            userInfo: [NSLocalizedDescriptionKey: "Local connector is closed"])
        }
        var nativeError: NSError?
        let page = runtime.listLinkedAccounts(
          connectionId, generation: generation, afterAccountID: afterAccountId,
          limit: limit, error: &nativeError)
        if let nativeError {
          throw nativeError
        }
        return page
      }
    }

    AsyncFunction("startWhatsAppPhoneLogin") {
      (connectionId: String, generation: String) async throws -> String in
      let runtime = try self.runtimeQueue.sync {
        guard let runtime = self.runtimes["whatsapp"] else {
          throw NSError(
            domain: "ConnectorRuntime", code: 5,
            userInfo: [NSLocalizedDescriptionKey: "Local connector is closed"])
        }
        return runtime
      }
      var nativeError: NSError?
      let status = runtime.startWhatsAppPhoneLogin(
        connectionId, generation: generation, error: &nativeError)
      if let nativeError { throw nativeError }
      return status
    }

    AsyncFunction("nextWhatsAppPhoneLoginStep") {
      (connectionId: String, generation: String, attemptId: String) async throws -> String in
      let runtime = try self.runtimeQueue.sync {
        guard let runtime = self.runtimes["whatsapp"] else {
          throw NSError(
            domain: "ConnectorRuntime", code: 5,
            userInfo: [NSLocalizedDescriptionKey: "Local connector is closed"])
        }
        return runtime
      }
      var nativeError: NSError?
      let status = runtime.nextWhatsAppPhoneLoginStep(
        connectionId, generation: generation, attemptID: attemptId, error: &nativeError)
      if let nativeError { throw nativeError }
      return status
    }

    AsyncFunction("submitWhatsAppPhoneNumber") {
      (connectionId: String, generation: String, attemptId: String, phoneNumber: String)
        async throws in
      let runtime = try self.runtimeQueue.sync {
        guard let runtime = self.runtimes["whatsapp"] else {
          throw NSError(
            domain: "ConnectorRuntime", code: 5,
            userInfo: [NSLocalizedDescriptionKey: "Local connector is closed"])
        }
        return runtime
      }
      try runtime.submitWhatsAppPhoneNumber(
        connectionId, generation: generation, attemptID: attemptId, phoneNumber: phoneNumber)
    }

    AsyncFunction("cancelWhatsAppPhoneLogin") {
      (connectionId: String, generation: String, attemptId: String) async throws in
      let runtime = try self.runtimeQueue.sync {
        guard let runtime = self.runtimes["whatsapp"] else {
          throw NSError(
            domain: "ConnectorRuntime", code: 5,
            userInfo: [NSLocalizedDescriptionKey: "Local connector is closed"])
        }
        return runtime
      }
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
    return try runtimeQueue.sync {
      guard let runtime = runtimes[network] else {
        throw NSError(
          domain: "ConnectorRuntime", code: 5,
          userInfo: [NSLocalizedDescriptionKey: "Local connector is closed"])
      }
      return runtime
    }
  }
}
