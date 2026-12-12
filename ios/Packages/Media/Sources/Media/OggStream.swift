import Foundation

/// One logical Ogg bitstream (RFC 3533) being written: its serial number and the next page's sequence number. A packet
/// never spans pages, since an Opus packet is far smaller than the most a page holds.
struct OggStream {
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
