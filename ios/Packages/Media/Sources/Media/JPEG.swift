import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Writes decoded frames as JPEG with no metadata, so neither a photo's location nor its camera leaves the phone.
enum JPEG {
    static let mimeType = "image/jpeg"
    static let pathExtension = "jpg"

    /// Writes the frame as it is drawn, at the codec's default quality.
    static func write(_ frame: CGImage, to file: URL) throws {
        guard
            let destination = CGImageDestinationCreateWithURL(file as CFURL, UTType.jpeg.identifier as CFString, 1, nil)
        else {
            throw CocoaError(.fileWriteUnknown)
        }
        CGImageDestinationAddImage(destination, frame, nil)
        guard CGImageDestinationFinalize(destination) else {
            throw CocoaError(.fileWriteUnknown)
        }
    }
}
