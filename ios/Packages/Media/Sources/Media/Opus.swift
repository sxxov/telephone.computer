import AVFAudio
import AudioToolbox
import Foundation

/// Writes a recording as Ogg Opus (RFC 7845), the one voice note format some networks take. The platform encodes Opus
/// but writes it only into CAF, so the recording is encoded into a CAF first and its packets are then framed as Ogg
/// here, with no library.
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

/// The packets of a CAF the platform encoded, with the packet table that says which of their frames are the
/// recording's.
private final class CAFPackets {
    let count: Int64
    let framesPerPacket: Int64
    let channels: UInt32
    /// The frames the encoder put before the recording, which a decoder skips.
    let primingFrames: Int64
    let validFrames: Int64
    private let file: AudioFileID
    private let maxPacketBytes: UInt32

    init(reading caf: URL) throws {
        var opened: AudioFileID?
        try checkStatus(AudioFileOpenURL(caf as CFURL, .readPermission, kAudioFileCAFType, &opened))
        guard let file = opened else {
            throw CocoaError(.fileReadUnknown)
        }
        self.file = file
        do {
            let format: AudioStreamBasicDescription = try Self.readProperty(kAudioFilePropertyDataFormat, of: file)
            let table: AudioFilePacketTableInfo = try Self.readProperty(kAudioFilePropertyPacketTableInfo, of: file)
            let count: UInt64 = try Self.readProperty(kAudioFilePropertyAudioDataPacketCount, of: file)
            maxPacketBytes = try Self.readProperty(kAudioFilePropertyMaximumPacketSize, of: file)
            self.count = Int64(count)
            framesPerPacket = Int64(format.mFramesPerPacket)
            channels = format.mChannelsPerFrame
            primingFrames = Int64(table.mPrimingFrames)
            validFrames = table.mNumberValidFrames
        } catch {
            AudioFileClose(file)
            throw error
        }
    }

    deinit {
        AudioFileClose(file)
    }

    /// Hands each packet over in order, with the frames it decodes to.
    func readEach(_ body: (Data, Int64) throws -> Void) throws {
        let batch: UInt32 = 256
        var buffer = Data(count: Int(maxPacketBytes * batch))
        var descriptions = [AudioStreamPacketDescription](repeating: .init(), count: Int(batch))
        var next: Int64 = 0
        while next < count {
            var bytes = UInt32(buffer.count)
            var read = batch
            try buffer.withUnsafeMutableBytes { raw in
                try checkStatus(
                    AudioFileReadPacketData(file, false, &bytes, &descriptions, next, &read, raw.baseAddress))
            }
            guard read > 0 else {
                throw CocoaError(.fileReadCorruptFile)
            }
            for description in descriptions.prefix(Int(read)) {
                let start = Int(description.mStartOffset)
                let frames = Int64(description.mVariableFramesInPacket)
                try body(
                    buffer.subdata(in: start..<start + Int(description.mDataByteSize)),
                    frames > 0 ? frames : framesPerPacket)
            }
            next += Int64(read)
        }
    }

    private static func readProperty<Value>(_ property: AudioFilePropertyID, of file: AudioFileID) throws -> Value {
        let value = UnsafeMutablePointer<Value>.allocate(capacity: 1)
        defer { value.deallocate() }
        var size = UInt32(MemoryLayout<Value>.size)
        try checkStatus(AudioFileGetProperty(file, property, &size, value))
        return value.pointee
    }
}

/// One logical Ogg bitstream (RFC 3533) being written: its serial number and the next page's sequence number. A packet
/// never spans pages, since an Opus packet is far smaller than the most a page holds.
private struct OggStream {
    static let beginsStream: UInt8 = 0x02
    static let endsStream: UInt8 = 0x04
    /// A page's lacing table has a one-byte length.
    static let maxSegments = 255
    /// A lacing value is one byte, so a segment is at most this long, and a shorter one ends its packet.
    private static let segmentBytes = 255

    let output: FileHandle
    private let serial = UInt32.random(in: .min ... .max)
    private var sequence: UInt32 = 0

    init(output: FileHandle) {
        self.output = output
    }

    /// The lacing values a page holding these packets needs. A packet that fills its last segment exactly takes an
    /// empty one after it, or a reader would join it to the next.
    static func countSegments(_ packets: [Data]) -> Int {
        packets.reduce(0) { $0 + $1.count / segmentBytes + 1 }
    }

    mutating func writePage(_ packets: [Data], granule: Int64, flags: UInt8) throws {
        guard Self.countSegments(packets) <= Self.maxSegments else {
            throw CocoaError(.fileWriteUnknown)
        }
        var page = Data("OggS".utf8)
        page.append(0)
        page.append(flags)
        page.appendLittleEndian(granule)
        page.appendLittleEndian(serial)
        page.appendLittleEndian(sequence)
        let checksumOffset = page.count
        page.appendLittleEndian(UInt32(0))
        page.append(UInt8(Self.countSegments(packets)))
        for packet in packets {
            page.append(contentsOf: repeatElement(UInt8(Self.segmentBytes), count: packet.count / Self.segmentBytes))
            page.append(UInt8(packet.count % Self.segmentBytes))
        }
        for packet in packets {
            page.append(packet)
        }
        var checksum = Data()
        checksum.appendLittleEndian(measureOggCRC(page))
        page.replaceSubrange(checksumOffset..<checksumOffset + 4, with: checksum)
        try output.write(contentsOf: page)
        sequence += 1
    }
}

/// Ogg's own CRC-32 table: most significant bit first, which zlib's, reflecting its bits, is not.
private let oggCRCTable: [UInt32] = (0..<256).map { byte in
    (0..<8).reduce(UInt32(byte) << 24) { crc, _ in
        crc & 0x8000_0000 != 0 ? (crc << 1) ^ 0x04C1_1DB7 : crc << 1
    }
}

/// A page's checksum, over the page with its checksum field zeroed. It starts from zero and is not inverted at the
/// end, unlike zlib's.
private func measureOggCRC(_ page: Data) -> UInt32 {
    page.reduce(UInt32(0)) { crc, byte in
        (crc << 8) ^ oggCRCTable[Int(UInt8(crc >> 24) ^ byte)]
    }
}

private func checkStatus(_ status: OSStatus) throws {
    guard status == noErr else {
        throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
    }
}

extension Data {
    fileprivate mutating func appendLittleEndian<Value: FixedWidthInteger>(_ value: Value) {
        Swift.withUnsafeBytes(of: value.littleEndian) { append(contentsOf: $0) }
    }
}
