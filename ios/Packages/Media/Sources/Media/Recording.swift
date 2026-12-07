import AVFAudio
import Foundation
import UniformTypeIdentifiers

/// Prepares audio: a recording the app made, which goes as a voice note with its waveform, or an audio file the user
/// picked. Either is copied as it is when the chat takes its type.
enum Recording {
    static func prepare(
        _ source: URL, asVoice: Bool, accepting accepts: Accepts, previewing previews: Previews,
        into outputs: Outputs
    ) throws -> Preparation {
        let type = UTType(filenameExtension: source.pathExtension)
        guard let audio = try? AVAudioFile(forReading: source), audio.length > 0 else {
            return .refused(.notConvertible)
        }
        let durationMs = Int64((Double(audio.length) / audio.fileFormat.sampleRate * 1000).rounded())
        guard durationMs <= accepts.maxDurationMs else {
            return .refused(.tooLong)
        }
        guard let type, let mimeType = accepts.chooseMIMEType(of: type) else {
            return .refused(.notConvertible)
        }
        let bytes = try outputs.measureBytes(source)
        guard bytes <= accepts.maxBytes else {
            return .refused(.tooLarge)
        }
        let file = outputs.makeFile(extension: type.preferredFilenameExtension ?? "")
        try FileManager.default.copyItem(at: source, to: file)
        let waveform = asVoice ? try measureWaveform(audio, bars: previews.waveformBars) : Data()
        return .prepared(
            PreparedFile(
                file: file, mimeType: mimeType, bytes: bytes, width: 0, height: 0, durationMs: durationMs,
                waveform: waveform, thumbnail: nil))
    }

    /// The recording's loudness over time: each bar is the loudest sample of its stretch, scaled so the loudest bar is
    /// 255, as a voice note draws it.
    private static func measureWaveform(_ audio: AVAudioFile, bars: Int) throws -> Data {
        guard bars > 0 else {
            return Data()
        }
        let framesPerBar = AVAudioFrameCount((audio.length + Int64(bars) - 1) / Int64(bars))
        guard let buffer = AVAudioPCMBuffer(pcmFormat: audio.processingFormat, frameCapacity: framesPerBar) else {
            return Data()
        }
        audio.framePosition = 0
        var peaks: [Float] = []
        while peaks.count < bars, audio.framePosition < audio.length {
            try audio.read(into: buffer, frameCount: framesPerBar)
            peaks.append(measurePeak(buffer))
        }
        let loudest = peaks.max() ?? 0
        return Data(peaks.map { loudest > 0 ? UInt8(($0 / loudest * 255).rounded()) : 0 })
    }

    private static func measurePeak(_ buffer: AVAudioPCMBuffer) -> Float {
        guard let channels = buffer.floatChannelData else {
            return 0
        }
        var peak: Float = 0
        for channel in 0..<Int(buffer.format.channelCount) {
            for frame in 0..<Int(buffer.frameLength) {
                peak = max(peak, abs(channels[channel][frame]))
            }
        }
        return peak
    }
}
