import Foundation
import UserNotifications

// Platform calls that read and ask for the permission to show notifications
// (C132, contracts/native/device.ts): the system's own authorization, for
// alerts, sounds and badges. They use the notification center only to read its
// settings and to ask; they never set its delegate, which is the push track's
// (foreground presentation and tap routing).
enum NotificationAuthorizationPlatform {
  /// Answers one of the two authorization calls with its encoded response.
  static func call(_ method: String) async throws -> String {
    switch method {
    case "readNotificationAuthorization":
      return try encode(await current())
    case "requestNotificationAuthorization":
      // The system shows its prompt only while nothing was answered; after an
      // answer this returns at once with the answer that stands.
      _ = try await UNUserNotificationCenter.current().requestAuthorization(options: [
        .alert, .sound, .badge,
      ])
      return try encode(await current())
    default:
      throw NSError(
        domain: "ConnectorRuntime", code: 8,
        userInfo: [NSLocalizedDescriptionKey: "Unsupported platform call"])
    }
  }

  /// Whether notifications are allowed now, and whether the system would still ask.
  private static func current() async -> (granted: Bool, canAskAgain: Bool) {
    let settings = await UNUserNotificationCenter.current().notificationSettings()
    switch settings.authorizationStatus {
    case .authorized, .provisional, .ephemeral:
      return (granted: true, canAskAgain: false)
    case .notDetermined:
      return (granted: false, canAskAgain: true)
    case .denied:
      return (granted: false, canAskAgain: false)
    @unknown default:
      return (granted: false, canAskAgain: false)
    }
  }

  private static func encode(_ answer: (granted: Bool, canAskAgain: Bool)) throws -> String {
    String(
      decoding: try JSONSerialization.data(withJSONObject: [
        "granted": answer.granted, "canAskAgain": answer.canAskAgain,
      ]), as: UTF8.self)
  }
}
