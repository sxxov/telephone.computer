import AVFAudio
import AudioToolbox
import Foundation
import Testing

@testable import Media

/// The Ogg framing over the CAF the platform encodes, while that CAF still exists to compare with: the Ogg file holds
/// the CAF's packets, every one, in order and unchanged, and ends where the recording does.
struct OpusTests {
    @Test func theOggFileHoldsEveryPacketTheCAFHolds() throws {
        let directory = try makeDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let fixture = try #require(
            Bundle.module.url(forResource: "recording", withExtension: "m4a", subdirectory: "Fixtures"))
        let caf = directory.appending(path: "recording.caf")
        let ogg = directory.appending(path: "recording.ogg")

        try Opus.encode(AVAudioFile(forReading: fixture), to: caf)
        try Opus.writeOgg(from: caf, inputSampleRate: 44_100, to: ogg)

        let packets = try readCAFPackets(caf)
        let pages = try readOggPages(Data(contentsOf: ogg))
        #expect(!packets.isEmpty)
        #expect(Array(pages.dropFirst(2).flatMap(\.packets)) == packets)
    }

    /// Lengths in 48 kHz frames, so no resampling blurs the end: under one packet, so the one audio page is also the
    /// last; under a page; ending, after the encoder's priming as seen on the Simulator, on a packet's edge and one
    /// frame past it; and over two pages.
    @Test(arguments: [480, 4_800, 47_688, 47_689, 100_000])
    func theLastGranuleEndsWhereTheRecordingDoes(frames: Int) throws {
        let directory = try makeDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let tone = directory.appending(path: "tone.caf")
        let caf = directory.appending(path: "opus.caf")
        let ogg = directory.appending(path: "opus.ogg")
        try writeTone(frames: frames, to: tone)

        try Opus.encode(AVAudioFile(forReading: tone), to: caf)
        try Opus.writeOgg(from: caf, inputSampleRate: 48_000, to: ogg)

        let pages = try readOggPages(Data(contentsOf: ogg))
        try #require(pages.count >= 3)
        #expect(pages.allSatisfy { $0.checksumHolds })
        #expect(Array(pages.dropFirst(2).flatMap(\.packets)) == (try readCAFPackets(caf)))
        let head = [UInt8](try #require(pages[0].packets.first))
        let preSkip = Int64(readLittleEndian(head, at: 10, bytes: 2))
        #expect(try #require(pages.last).granule - preSkip == Int64(frames))
        #expect(pages.map { $0.flags & OggPage.endsStream != 0 }.filter(\.self).count == 1)
        #expect(try #require(pages.last).flags & OggPage.endsStream != 0)
    }
}

private func makeDirectory() throws -> URL {
    let directory = URL.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    return directory
}

/// A mono 48 kHz tone of exactly this many frames, as float PCM in a CAF. The file is closed when this returns.
private func writeTone(frames: Int, to file: URL) throws {
    let settings: [String: Any] = [
        AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 48_000, AVNumberOfChannelsKey: 1,
        AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true,
    ]
    let tone = try AVAudioFile(forWriting: file, settings: settings)
    let buffer = try #require(
        AVAudioPCMBuffer(pcmFormat: tone.processingFormat, frameCapacity: AVAudioFrameCount(frames)))
    buffer.frameLength = AVAudioFrameCount(frames)
    let samples = try #require(buffer.floatChannelData)[0]
    for frame in 0..<frames {
        samples[frame] = 0.5 * sin(Float(frame) * 2 * .pi * 440 / 48_000)
    }
    try tone.write(from: buffer)
}

/// The CAF's packets as the platform reads them back.
private func readCAFPackets(_ caf: URL) throws -> [Data] {
    var opened: AudioFileID?
    try #require(AudioFileOpenURL(caf as CFURL, .readPermission, kAudioFileCAFType, &opened) == noErr)
    let file = try #require(opened)
    defer { AudioFileClose(file) }
    var count: UInt64 = 0
    var countSize = UInt32(MemoryLayout<UInt64>.size)
    try #require(AudioFileGetProperty(file, kAudioFilePropertyAudioDataPacketCount, &countSize, &count) == noErr)
    var packets: [Data] = []
    for index in 0..<Int64(count) {
        var description = AudioStreamPacketDescription()
        var bytes = UInt32(1 << 16)
        var one: UInt32 = 1
        var packet = Data(count: Int(bytes))
        let status = packet.withUnsafeMutableBytes {
            AudioFileReadPacketData(file, false, &bytes, &description, index, &one, $0.baseAddress)
        }
        try #require(status == noErr && one == 1)
        packets.append(packet.prefix(Int(description.mDataByteSize)))
    }
    return packets
}
