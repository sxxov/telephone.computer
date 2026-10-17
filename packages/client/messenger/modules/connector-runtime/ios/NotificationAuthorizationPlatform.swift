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

  /// The system's authorization status, as the contract names it (`NotificationAuthorization`):
  /// `not_determined` until the app has asked, which is when the system still shows its prompt.
  private static func current() async -> String {
    let settings = await UNUserNotificationCenter.current().notificationSettings()
    switch settings.authorizationStatus {
    case .authorized:
      return "granted"
    case .provisional:
      return "provisional"
    case .ephemeral:
      return "ephemeral"
    case .notDetermined:
      return "not_determined"
    case .denied:
      return "denied"
    @unknown default:
      return "denied"
    }
  }

  private static func encode(_ status: String) throws -> String {
    String(
      decoding: try JSONSerialization.data(withJSONObject: ["status": status]), as: UTF8.self)
  }
}
