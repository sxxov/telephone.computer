import AVFAudio
import Foundation
import UniformTypeIdentifiers

/// Prepares audio: a recording the app made, which goes as a voice note with its waveform, or an audio file the user
/// picked. Either is copied as it is when the chat takes its type. A recording for a chat that takes voice notes only
/// as Ogg Opus is encoded into it.
enum Audio {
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
        let file: URL
        let mimeType: String
        let bytes: Int64
        if let type, let ownMIMEType = accepts.chooseMIMEType(of: type) {
            bytes = try source.measureBytes()
            guard bytes <= accepts.maxBytes else {
                return .refused(.tooLarge)
            }
            file = outputs.makeFile(as: type)
            mimeType = ownMIMEType
            try FileManager.default.copyItem(at: source, to: file)
        } else if asVoice, accepts.admits(Opus.oggMIMEType), audio.processingFormat.channelCount <= Opus.maxChannels {
            let caf = outputs.makeScratch(as: UTType(filenameExtension: "caf"))
            file = outputs.makeFile(as: UTType(filenameExtension: "ogg"))
            mimeType = Opus.oggMIMEType
            try Opus.encode(audio, to: caf)
            try Opus.writeOgg(from: caf, inputSampleRate: Int(audio.fileFormat.sampleRate), to: file)
            try FileManager.default.removeItem(at: caf)
            // Only the Ogg file's own size says whether it fits; the recording's says nothing about it.
            bytes = try file.measureBytes()
            guard bytes <= accepts.maxBytes else {
                return .refused(.tooLarge)
            }
        } else {
            return .refused(.notConvertible)
        }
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
