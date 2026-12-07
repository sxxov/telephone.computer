import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Prepares a photo: ImageIO decodes it downsampled to the chat's bounds, upright, and writes it as JPEG, which also
/// turns HEIC into what every network takes.
enum Photo {
    static func prepare(
        _ source: URL, accepting accepts: Accepts, previewing previews: Previews, into outputs: Outputs
    ) throws -> Preparation {
        guard let mimeType = UTType.jpeg.preferredMIMEType, accepts.admits(mimeType),
            let image = CGImageSourceCreateWithURL(source as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
            let shown = measureShownSize(image)
        else {
            return .refused(.notConvertible)
        }
        let scale = accepts.measureScale(width: shown.width, height: shown.height)
        let longerSide = Int((max(shown.width, shown.height) * scale).rounded(.down))
        guard longerSide > 0, let frame = decode(image, longerSide: longerSide),
            let thumbnail = decode(image, longerSide: previews.thumbnailSide)
        else {
            return .refused(.notConvertible)
        }
        let file = outputs.makeFile(as: .jpeg)
        try JPEG.write(frame, to: file)
        let bytes = try file.measureBytes()
        guard bytes <= accepts.maxBytes else {
            return .refused(.tooLarge)
        }
        let thumbnailFile = outputs.makeFile(as: .jpeg)
        try JPEG.write(thumbnail, to: thumbnailFile)
        return .prepared(
            PreparedFile(
                file: file, mimeType: mimeType, bytes: bytes, width: frame.width, height: frame.height,
                durationMs: 0, waveform: Data(), thumbnail: thumbnailFile))
    }

    /// The first frame's size as it is shown, read from the header alone: a quarter turn swaps its sides.
    private static func measureShownSize(_ image: CGImageSource) -> CGSize? {
        guard CGImageSourceGetCount(image) > 0,
            let properties = CGImageSourceCopyPropertiesAtIndex(image, 0, nil) as? [CFString: Any],
            let width = properties[kCGImagePropertyPixelWidth] as? Int,
            let height = properties[kCGImagePropertyPixelHeight] as? Int, width > 0, height > 0
        else {
            return nil
        }
        let orientation = properties[kCGImagePropertyOrientation] as? UInt32
        let turned = orientation.flatMap(CGImagePropertyOrientation.init(rawValue:))?.isQuarterTurn ?? false
        return turned ? CGSize(width: height, height: width) : CGSize(width: width, height: height)
    }

    /// Decodes the first frame upright with its longer side at most this long, never decoding it whole first.
    private static func decode(_ image: CGImageSource, longerSide: Int) -> CGImage? {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: longerSide,
        ]
        return CGImageSourceCreateThumbnailAtIndex(image, 0, options as CFDictionary)
    }
}

extension CGImagePropertyOrientation {
    /// Whether the frame is stored a quarter turn from how it is shown.
    fileprivate var isQuarterTurn: Bool {
        switch self {
        case .left, .leftMirrored, .right, .rightMirrored: true
        default: false
        }
    }
}
