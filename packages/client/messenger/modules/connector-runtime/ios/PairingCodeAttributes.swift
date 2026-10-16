import ActivityKit
import Foundation

// The Live Activity that keeps WhatsApp's pairing code in view while the
// person is in WhatsApp (plan064 M11). This file is compiled into the app's
// module and copied into the PairingCodeWidget extension by
// plugins/ios-pairing-live-activity.cjs: both sides must see the same type.
// The code lives in the activity's content and nowhere else.
struct PairingCodeAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    enum Phase: String, Codable, Hashable {
      case showing
      case linked
      case expired
    }

    // Empty once the phase is not `showing`: a finished activity keeps no code.
    var code: String
    // The display bound the countdown runs to (the stale date is the same instant).
    var expiresAt: Date
    var phase: Phase
  }
}
