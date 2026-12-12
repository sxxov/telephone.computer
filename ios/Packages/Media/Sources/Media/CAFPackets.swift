import AudioToolbox
import Foundation

/// The packets of a CAF the platform encoded, with the packet table that says which of their frames are the
/// recording's.
final class CAFPackets {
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
