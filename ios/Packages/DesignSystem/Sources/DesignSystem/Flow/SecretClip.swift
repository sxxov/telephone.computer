import UIKit
import UniformTypeIdentifiers

/// Copies a secret, such as a link's pairing code, to this phone's pasteboard alone, never Universal Clipboard's other
/// devices, and only for as long as a code is worth typing, as Android's makeSecretClip marks its clip sensitive.
public func copySecret(_ secret: String) {
    UIPasteboard.general.setItems(
        [[UTType.plainText.identifier: secret]],
        options: [.localOnly: true, .expirationDate: Date.now.addingTimeInterval(copiedSecretLife)])
}

/// Long enough to switch to the network's app and type the code, and short enough that it does not outlast the link:
/// a network's pairing code lives a few minutes.
private let copiedSecretLife: TimeInterval = 5 * 60
