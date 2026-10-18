import ActivityKit
import Foundation
import OSLog
import UIKit

// Platform calls that keep WhatsApp's pairing code in view while the person is
// in WhatsApp (plan064 M11, contracts/native/pairing.ts): a Live Activity,
// started from the foreground when the code is issued. The code is held in the
// activity's content only. It is never logged, never put in a URL and never
// sent anywhere; log lines are fixed strings.
enum PairingCodePlatform {
  private struct ShowRequest: Decodable {
    let code: String
    let expiresAt: Double
  }

  private struct EndRequest: Decodable {
    let reason: String
  }

  // WhatsApp's own launch scheme. It opens the app and nothing inside it: no
  // link reaches Linked devices (research 2026-10-16T23-22-19).
  private static let whatsAppURL = URL(string: "whatsapp://app")

  /// Answers one of the pairing platform calls with its encoded response.
  static func call(_ method: String, _ request: String) async throws -> String {
    switch method {
    case "startPairingGuide":
      // iOS has no guide window (C137 leaves its picture-in-picture to the owner): the Live Activity
      // starts with the code. This answers whether it will be able to show.
      let shown = ActivityAuthorizationInfo().areActivitiesEnabled
      return try encode(["presentation": shown ? "live_activity" : "none"])
    case "showPairingCode":
      let shown = try JSONDecoder().decode(ShowRequest.self, from: Data(request.utf8))
      let presentation = await PairingCodeActivity.shared.show(
        code: shown.code, expiresAt: Date(timeIntervalSince1970: shown.expiresAt / 1000))
      return try encode(["presentation": presentation])
    case "endPairingCode":
      let ended = try JSONDecoder().decode(EndRequest.self, from: Data(request.utf8))
      return try encode(["ended": await PairingCodeActivity.shared.end(reason: ended.reason)])
    case "openWhatsApp":
      return try encode(["opened": await openWhatsApp()])
    default:
      throw NSError(
        domain: "ConnectorRuntime", code: 8,
        userInfo: [NSLocalizedDescriptionKey: "Unsupported platform call"])
    }
  }

  private static func encode(_ response: [String: Any]) throws -> String {
    String(decoding: try JSONSerialization.data(withJSONObject: response), as: UTF8.self)
  }

  @MainActor
  private static func openWhatsApp() async -> Bool {
    guard let url = whatsAppURL else { return false }
    return await UIApplication.shared.open(url, options: [:])
  }
}

actor PairingCodeActivity {
  static let shared = PairingCodeActivity()

  private let log = Logger(subsystem: "computer.telephone.messenger", category: "pairing")
  private var expiry: Task<Void, Never>?

  /// Shows the code, replacing the one already shown, and answers where it is
  /// visible: `live_activity`, or `none` when the person turned Live Activities
  /// off for this app or the system refused the request.
  func show(code: String, expiresAt: Date) async -> String {
    guard ActivityAuthorizationInfo().areActivitiesEnabled else {
      log.info("pairing.not_shown reason=activities_disabled")
      return "none"
    }
    expiry?.cancel()
    expiry = nil
    let content = ActivityContent(
      state: PairingCodeAttributes.ContentState(code: code, expiresAt: expiresAt, phase: .showing),
      staleDate: expiresAt)
    var shown = Activity<PairingCodeAttributes>.activities
    if let current = shown.first {
      // A re-issued code replaces the one shown, with a new countdown.
      shown.removeFirst()
      await current.update(content)
      for extra in shown { await extra.end(nil, dismissalPolicy: .immediate) }
    } else {
      do {
        _ = try Activity<PairingCodeAttributes>.request(
          attributes: PairingCodeAttributes(), content: content, pushType: nil)
      } catch {
        // The request fails when the app is not in the foreground or the system
        // is out of activity slots; the error text is not logged.
        log.error("pairing.not_shown reason=request_failed")
        return "none"
      }
    }
    log.info("pairing.shown presentation=live_activity")
    expiry = Task { await self.expire(at: expiresAt) }
    return "live_activity"
  }

  /// Ends the activity for `reason` and answers whether one was showing. A
  /// linked activity says so for a few seconds and an expired one says why it
  /// went; a cancelled or failed one goes at once.
  func end(reason: String) async -> Bool {
    expiry?.cancel()
    expiry = nil
    switch reason {
    case "linked": return await finish(.linked, reason: reason, dismissAfter: 6)
    case "expired": return await finish(.expired, reason: reason, dismissAfter: 30)
    default: return await finish(nil, reason: reason, dismissAfter: 0)
    }
  }

  // The countdown reached its end while the app was still running. A
  // suspended app does not get here: the system marks the activity stale at
  // the same instant, the views show the expired state, and this runs when
  // the app wakes.
  private func expire(at date: Date) async {
    let seconds = date.timeIntervalSinceNow
    if seconds > 0 { try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000)) }
    if Task.isCancelled { return }
    expiry = nil
    _ = await finish(.expired, reason: "expired", dismissAfter: 30)
  }

  private func finish(
    _ phase: PairingCodeAttributes.ContentState.Phase?, reason: String, dismissAfter: TimeInterval
  ) async -> Bool {
    let activities = Activity<PairingCodeAttributes>.activities
    guard !activities.isEmpty else { return false }
    for activity in activities {
      guard let phase else {
        await activity.end(nil, dismissalPolicy: .immediate)
        continue
      }
      let last = ActivityContent(
        state: PairingCodeAttributes.ContentState(code: "", expiresAt: Date(), phase: phase),
        staleDate: nil)
      await activity.end(
        last, dismissalPolicy: .after(Date().addingTimeInterval(dismissAfter)))
    }
    log.info("pairing.ended reason=\(reason, privacy: .public)")
    return true
  }
}
