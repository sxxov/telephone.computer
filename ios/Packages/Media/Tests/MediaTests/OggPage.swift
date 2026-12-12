import Foundation
import Testing

/// One page of an Ogg file as a reader sees it (RFC 3533), so a test checks what the preparer wrote from its bytes.
struct OggPage {
    static let beginsStream: UInt8 = 0x02
    static let endsStream: UInt8 = 0x04

    var flags: UInt8
    var granule: Int64
    var serial: UInt32
    var sequence: UInt32
    /// Whether the stored checksum is the one Ogg's CRC-32 gives over the page.
    var checksumHolds: Bool
    /// The packets the page holds whole; the writer under test never splits one across pages.
    var packets: [Data]
}

/// Every page of an Ogg file, in order, failing the test at bytes that are no page.
func readOggPages(_ file: Data) throws -> [OggPage] {
    let bytes = [UInt8](file)
    var pages: [OggPage] = []
    var offset = 0
    while offset < bytes.count {
        try #require(bytes.count - offset >= 27)
        try #require(Array(bytes[offset..<offset + 4]) == Array("OggS".utf8))
        let segmentCount = Int(bytes[offset + 26])
        try #require(bytes.count - offset >= 27 + segmentCount)
        let lacing = bytes[offset + 27..<offset + 27 + segmentCount]
        let headerLength = 27 + segmentCount
        let bodyLength = lacing.reduce(0) { $0 + Int($1) }
        try #require(bytes.count - offset >= headerLength + bodyLength)
        let page = Array(bytes[offset..<offset + headerLength + bodyLength])
        var sizes: [Int] = []
        var size = 0
        for value in lacing {
            size += Int(value)
            if value < 255 {
                sizes.append(size)
                size = 0
            }
        }
        try #require(size == 0)
        var packets: [Data] = []
        var start = headerLength
        for size in sizes {
            packets.append(Data(page[start..<start + size]))
            start += size
        }
        var unchecked = page
        unchecked.replaceSubrange(22..<26, with: [0, 0, 0, 0])
        pages.append(
            OggPage(
                flags: page[5], granule: Int64(bitPattern: readLittleEndian(page, at: 6, bytes: 8)),
                serial: UInt32(readLittleEndian(page, at: 14, bytes: 4)),
                sequence: UInt32(readLittleEndian(page, at: 18, bytes: 4)),
                checksumHolds: UInt32(readLittleEndian(page, at: 22, bytes: 4)) == measureOggCRC(unchecked),
                packets: packets))
        offset += page.count
    }
    return pages
}

func readLittleEndian(_ bytes: [UInt8], at offset: Int, bytes count: Int) -> UInt64 {
    (0..<count).reduce(UInt64(0)) { $0 | UInt64(bytes[offset + $1]) << (8 * $1) }
}

/// Ogg's CRC-32, bit by bit as RFC 3533 states it: polynomial 0x04C11DB7, most significant bit first, from zero, with
/// no final inversion.
private func measureOggCRC(_ bytes: [UInt8]) -> UInt32 {
    var crc: UInt32 = 0
    for byte in bytes {
        crc ^= UInt32(byte) << 24
        for _ in 0..<8 {
            crc = crc & 0x8000_0000 != 0 ? (crc << 1) ^ 0x04C1_1DB7 : crc << 1
        }
    }
    return crc
}
