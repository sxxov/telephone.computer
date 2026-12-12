import AVFAudio
import AudioToolbox
import Foundation

/// Writes a recording as Ogg Opus (RFC 7845), the one voice note format some networks take. The platform encodes Opus
/// but writes it only into CAF, so the recording is encoded into a CAF first and its packets are then framed as Ogg,
/// with no library.
enum Opus {
    /// The MIME type of what `writeOgg` writes.
    static let oggMIMEType = "audio/ogg; codecs=opus"
    /// The head declares channel mapping family 0, which carries mono or stereo only.
    static let maxChannels: AVAudioChannelCount = 2
    /// Opus decodes at 48 kHz whatever the input rate, and Ogg counts its granule positions at that rate.
    private static let sampleRate = 48_000
    /// 20 ms, the frame the platform's encoder was seen writing into CAF on the Simulator.
    private static let framesPerPacket: UInt32 = 960
    /// A page holds about a second of packets, so a reader seeking in the file skips through few pages.
    private static let samplesPerPage = Int64(sampleRate)

    /// Encodes the recording into a CAF of Opus packets at 48 kHz, its channels kept. The platform's converter
    /// resamples it, and the CAF's packet table records the encoder's priming and the recording's own length.
    static func encode(_ audio: AVAudioFile, to caf: URL) throws {
        let format = audio.processingFormat
        var opus = AudioStreamBasicDescription(
            mSampleRate: Double(sampleRate), mFormatID: kAudioFormatOpus, mFormatFlags: 0, mBytesPerPacket: 0,
            mFramesPerPacket: framesPerPacket, mBytesPerFrame: 0, mChannelsPerFrame: format.channelCount,
            mBitsPerChannel: 0, mReserved: 0)
        var created: ExtAudioFileRef?
        try checkStatus(
            ExtAudioFileCreateWithURL(
                caf as CFURL, kAudioFileCAFType, &opus, nil, AudioFileFlags.eraseFile.rawValue, &created))
        guard let file = created else {
            throw CocoaError(.fileWriteUnknown)
        }
        do {
            try writePCM(audio, to: file)
        } catch {
            ExtAudioFileDispose(file)
            throw error
        }
        // Disposing flushes the encoder's last packet and writes the packet table.
        try checkStatus(ExtAudioFileDispose(file))
    }

    /// Frames the CAF's Opus packets as an Ogg Opus file: OpusHead alone on the first page, OpusTags alone on the
    /// second, then the packets, each page's granule position counting 48 kHz samples from the start, the last page's
    /// trimmed to the recording's end.
    static func writeOgg(from caf: URL, inputSampleRate: Int, to ogg: URL) throws {
        let source = try CAFPackets(reading: caf)
        let end = source.primingFrames + source.validFrames
        let encoded = source.count * source.framesPerPacket
        guard source.count > 0, source.primingFrames <= UInt16.max, end <= encoded else {
            throw CocoaError(.fileReadCorruptFile)
        }
        guard FileManager.default.createFile(atPath: ogg.path(percentEncoded: false), contents: nil) else {
            throw CocoaError(.fileWriteUnknown)
        }
        let output = try FileHandle(forWritingTo: ogg)
        defer { try? output.close() }
        var stream = OggStream(output: output)
        let head = makeHead(
            channels: UInt8(source.channels), preSkip: UInt16(source.primingFrames), inputRate: inputSampleRate)
        try stream.writePage([head], granule: 0, flags: OggStream.beginsStream)
        try stream.writePage([makeTags()], granule: 0, flags: 0)

        var page: [Data] = []
        var samples: Int64 = 0
        var pageStart: Int64 = 0
        var framed: Int64 = 0
        try source.readEach { packet, frames in
            if !page.isEmpty, OggStream.countSegments(page + [packet]) > OggStream.maxSegments {
                try stream.writePage(page, granule: samples, flags: 0)
                page = []
                pageStart = samples
            }
            page.append(packet)
            samples += frames
            framed += 1
            if framed == source.count {
                // The last page's granule may trim only samples of its own packets (RFC 7845 4.4).
                guard end >= pageStart else {
                    throw CocoaError(.fileReadCorruptFile)
                }
                try stream.writePage(page, granule: end, flags: OggStream.endsStream)
            } else if samples - pageStart >= samplesPerPage {
                try stream.writePage(page, granule: samples, flags: 0)
                page = []
                pageStart = samples
            }
        }
    }

    private static func writePCM(_ audio: AVAudioFile, to file: ExtAudioFileRef) throws {
        var client = audio.processingFormat.streamDescription.pointee
        try checkStatus(
            ExtAudioFileSetProperty(
                file, kExtAudioFileProperty_ClientDataFormat, UInt32(MemoryLayout<AudioStreamBasicDescription>.size),
                &client))
        guard let buffer = AVAudioPCMBuffer(pcmFormat: audio.processingFormat, frameCapacity: 4096) else {
            throw CocoaError(.fileWriteUnknown)
        }
        audio.framePosition = 0
        while audio.framePosition < audio.length {
            try audio.read(into: buffer)
            try checkStatus(ExtAudioFileWrite(file, buffer.frameLength, buffer.audioBufferList))
        }
    }

    /// The identification header (RFC 7845 5.1): mapping family 0, no output gain. The input rate is only what the
    /// recording was, for a decoder that wants to play it back at that rate.
    private static func makeHead(channels: UInt8, preSkip: UInt16, inputRate: Int) -> Data {
        var head = Data("OpusHead".utf8)
        head.append(1)
        head.append(channels)
        head.appendLittleEndian(preSkip)
        head.appendLittleEndian(UInt32(inputRate))
        head.appendLittleEndian(Int16(0))
        head.append(0)
        return head
    }

    /// The comment header (RFC 7845 5.2): the encoder's name and no comments, so nothing about the recording.
    private static func makeTags() -> Data {
        let vendor = Data("AudioToolbox".utf8)
        var tags = Data("OpusTags".utf8)
        tags.appendLittleEndian(UInt32(vendor.count))
        tags.append(vendor)
        tags.appendLittleEndian(UInt32(0))
        return tags
    }
}

func checkStatus(_ status: OSStatus) throws {
    guard status == noErr else {
        throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
    }
}

extension Data {
    mutating func appendLittleEndian<Value: FixedWidthInteger>(_ value: Value) {
        Swift.withUnsafeBytes(of: value.littleEndian) { append(contentsOf: $0) }
    }
}
