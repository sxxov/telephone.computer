// Opens the Mac's AirDrop sheet with one file, for `npm run deploy` (scripts/deploy/apps/ios.ts): the owner picks
// their iPhone and the file lands in Files there. Run as `xcrun swift airdrop.swift <file>`. Exits 0 once the file
// is sent, 1 if sending fails or is cancelled, 2 if AirDrop is unavailable (turned off, or no Wi-Fi or Bluetooth).

import AppKit

final class Sender: NSObject, NSSharingServiceDelegate {
  func sharingService(_ sharingService: NSSharingService, didShareItems items: [Any]) {
    exit(0)
  }

  func sharingService(
    _ sharingService: NSSharingService, didFailToShareItems items: [Any], error: Error
  ) {
    FileHandle.standardError.write("AirDrop did not send the file: \(error.localizedDescription)\n".data(using: .utf8)!)
    exit(1)
  }
}

guard CommandLine.arguments.count == 2 else {
  FileHandle.standardError.write("usage: airdrop.swift <file>\n".data(using: .utf8)!)
  exit(2)
}
let file = URL(fileURLWithPath: CommandLine.arguments[1])
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
guard let service = NSSharingService(named: .sendViaAirDrop), service.canPerform(withItems: [file])
else {
  FileHandle.standardError.write("AirDrop is not available: turn it on in Control Centre (with Wi-Fi and Bluetooth)\n".data(using: .utf8)!)
  exit(2)
}
let sender = Sender()
service.delegate = sender
app.activate(ignoringOtherApps: true)
service.perform(withItems: [file])
app.run()
