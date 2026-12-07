import AVFoundation
import Foundation
import UniformTypeIdentifiers

/// Prepares a video: AVFoundation exports it as H.264 in MP4, scaled into the chat's bounds and upright, with its
/// personal metadata (location, device) dropped, and its first frame as the thumbnail.
enum Video {
    static func prepare(
        _ source: URL, accepting accepts: Accepts, previewing previews: Previews, into outputs: Outputs
    ) async throws -> Preparation {
        let asset = AVURLAsset(url: source)
        guard let mimeType = UTType.mpeg4Movie.preferredMIMEType, accepts.admits(mimeType),
            let track = try? await asset.loadTracks(withMediaType: .video).first,
            let (duration, isExportable) = try? await asset.load(.duration, .isExportable), isExportable
        else {
            return .refused(.notConvertible)
        }
        guard duration.milliseconds <= accepts.maxDurationMs else {
            return .refused(.tooLong)
        }
        let composition = try await makeComposition(asset, track: track, duration: duration, accepting: accepts)
        guard let session = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetHighestQuality) else {
            return .refused(.notConvertible)
        }
        session.videoComposition = composition
        session.shouldOptimizeForNetworkUse = true
        session.metadataItemFilter = .forSharing()
        let file = outputs.makeFile(as: .mpeg4Movie)
        try await session.export(to: file, as: .mp4)
        let bytes = try file.measureBytes()
        guard bytes <= accepts.maxBytes else {
            return .refused(.tooLarge)
        }
        let exported = AVURLAsset(url: file)
        guard let exportedTrack = try await exported.loadTracks(withMediaType: .video).first else {
            return .refused(.notConvertible)
        }
        let shown = try await measureShownSize(exportedTrack)
        let thumbnail = outputs.makeFile(as: .jpeg)
        try await writeFirstFrame(exported, to: thumbnail, previewing: previews)
        return .prepared(
            PreparedFile(
                file: file, mimeType: mimeType, bytes: bytes, width: Int(shown.width), height: Int(shown.height),
                durationMs: try await exported.load(.duration).milliseconds, waveform: Data(), thumbnail: thumbnail))
    }

    /// The composition that draws the track upright and scaled into the chat's bounds. Its sides are even, since
    /// H.264's 4:2:0 chroma halves each one.
    private static func makeComposition(
        _ asset: AVAsset, track: AVAssetTrack, duration: CMTime, accepting accepts: Accepts
    ) async throws -> AVVideoComposition {
        let transform = try await track.load(.preferredTransform)
        let shown = try await measureShownSize(track)
        let scale = accepts.measureScale(width: shown.width, height: shown.height)
        let renderSize = CGSize(
            width: roundDownToEven(shown.width * scale), height: roundDownToEven(shown.height * scale))
        let upright = transform.concatenating(CGAffineTransform(scaleX: scale, y: scale))
        var layer = AVVideoCompositionLayerInstruction.Configuration(assetTrack: track)
        layer.setTransform(upright, at: .zero)
        var instruction = AVVideoCompositionInstruction.Configuration()
        instruction.timeRange = CMTimeRange(start: .zero, duration: duration)
        instruction.layerInstructions = [AVVideoCompositionLayerInstruction(configuration: layer)]
        var configuration = try await AVVideoComposition.Configuration(for: asset)
        configuration.renderSize = renderSize
        configuration.instructions = [AVVideoCompositionInstruction(configuration: instruction)]
        return AVVideoComposition(configuration: configuration)
    }

    /// The track's frame as it is shown: its natural size through its rotation.
    private static func measureShownSize(_ track: AVAssetTrack) async throws -> CGSize {
        let (natural, transform) = try await track.load(.naturalSize, .preferredTransform)
        let turned = CGRect(origin: .zero, size: natural).applying(transform)
        return CGSize(width: abs(turned.width), height: abs(turned.height))
    }

    private static func roundDownToEven(_ side: CGFloat) -> CGFloat {
        max(2, (side / 2).rounded(.down) * 2)
    }

    /// Writes the exported video's first frame, upright, as the thumbnail.
    private static func writeFirstFrame(_ asset: AVAsset, to file: URL, previewing previews: Previews) async throws {
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: previews.thumbnailSide, height: previews.thumbnailSide)
        let (frame, _) = try await generator.image(at: .zero)
        try JPEG.write(frame, to: file)
    }
}

extension CMTime {
    /// The time in whole milliseconds, as the core counts durations.
    var milliseconds: Int64 {
        Int64((seconds * 1000).rounded())
    }
}
