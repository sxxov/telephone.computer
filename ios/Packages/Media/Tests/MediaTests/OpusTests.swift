import AVFAudio
import AudioToolbox
import Foundation
import Testing

@testable import Media

/// The Ogg framing over the CAF the platform encodes, while that CAF still exists to compare with: the Ogg file holds
/// the CAF's packets, every one, in order and unchanged.
struct OpusTests {
    @Test func theOggFileHoldsEveryPacketTheCAFHolds() throws {
        let directory = URL.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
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
