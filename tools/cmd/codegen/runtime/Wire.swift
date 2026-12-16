// The protobuf wire codec the generated types use: no protobuf runtime, only the shapes schema/ uses.

import Foundation

func required<T>(_ value: T?, _ field: String) throws -> T {
    guard let value else { throw CoreAPIError.malformed("missing " + field) }
    return value
}

protocol ProtoMessage: Sendable {
    init(proto r: inout ProtoReader) throws
    func write(to w: inout ProtoWriter)
}

extension ProtoMessage {
    func encoded() -> Data {
        var w = ProtoWriter()
        write(to: &w)
        return Data(w.bytes)
    }
}

protocol ProtoEnum: RawRepresentable where RawValue == Int32 {}

extension Date: ProtoMessage {
    init(proto r: inout ProtoReader) throws {
        var seconds: Int64 = 0
        var nanos: Int32 = 0
        while let tag = try r.next() {
            switch tag.field {
            case 1: seconds = try r.int64()
            case 2: nanos = try r.int32()
            default: try r.skip(tag.wire)
            }
        }
        self.init(timeIntervalSince1970: Double(seconds) + Double(nanos) / 1e9)
    }

    func write(to w: inout ProtoWriter) {
        let seconds = timeIntervalSince1970.rounded(.down)
        w.int64(1, Int64(seconds))
        w.int32(2, min(Int32(((timeIntervalSince1970 - seconds) * 1e9).rounded()), 999_999_999))
    }
}

/// delimited splits a stream of messages, each after its length as a varint, as Go's protodelim writes them: each
/// message's bytes in order, for its codec or a transport to read. A length past the stream's end fails as malformed.
public func delimited(_ data: Data) throws -> [Data] {
    var r = ProtoReader(data)
    var messages: [Data] = []
    while !r.atEnd { messages.append(Data(try r.lengthDelimited())) }
    return messages
}

/// ProtoReader decodes the protobuf wire format the core's Go types encode.
struct ProtoReader {
    private var bytes: ArraySlice<UInt8>

    init(_ data: Data) { bytes = ArraySlice(data) }

    init(_ bytes: ArraySlice<UInt8>) { self.bytes = bytes }

    var atEnd: Bool { bytes.isEmpty }

    mutating func next() throws -> (field: Int, wire: Int)? {
        if bytes.isEmpty { return nil }
        let tag = try varint()
        return (Int(tag >> 3), Int(tag & 7))
    }

    mutating func skip(_ wire: Int) throws {
        switch wire {
        case 0: _ = try varint()
        case 1: try drop(8)
        case 2: _ = try lengthDelimited()
        case 5: try drop(4)
        default: throw CoreAPIError.malformed("wire type \(wire)")
        }
    }

    mutating func string() throws -> String { String(decoding: try lengthDelimited(), as: UTF8.self) }
    mutating func bool() throws -> Bool { try varint() != 0 }
    mutating func int32() throws -> Int32 { Int32(truncatingIfNeeded: try varint()) }
    mutating func int64() throws -> Int64 { Int64(bitPattern: try varint()) }
    mutating func uint32() throws -> UInt32 { UInt32(truncatingIfNeeded: try varint()) }
    mutating func uint64() throws -> UInt64 { try varint() }

    mutating func enumValue<T: ProtoEnum>(_: T.Type) throws -> T {
        let raw = try int32()
        guard let value = T(rawValue: raw) else { throw CoreAPIError.malformed("\(T.self) \(raw)") }
        return value
    }

    mutating func message<T: ProtoMessage>(_: T.Type) throws -> T {
        var r = ProtoReader(try lengthDelimited())
        return try T(proto: &r)
    }

    private mutating func varint() throws -> UInt64 {
        var value: UInt64 = 0
        var shift: UInt64 = 0
        while shift < 64, let byte = bytes.popFirst() {
            value |= UInt64(byte & 0x7f) << shift
            if byte < 0x80 { return value }
            shift += 7
        }
        throw CoreAPIError.malformed("varint")
    }

    mutating func lengthDelimited() throws -> ArraySlice<UInt8> {
        let count = try varint()
        guard count <= UInt64(bytes.count) else { throw CoreAPIError.malformed("length") }
        defer { bytes = bytes.dropFirst(Int(count)) }
        return bytes.prefix(Int(count))
    }

    private mutating func drop(_ count: Int) throws {
        guard bytes.count >= count else { throw CoreAPIError.malformed("fixed") }
        bytes = bytes.dropFirst(count)
    }
}

/// ProtoWriter encodes the protobuf wire format, leaving out zero scalars as proto3 does.
struct ProtoWriter {
    private(set) var bytes: [UInt8] = []

    mutating func string(_ field: Int, _ value: String) {
        if value.isEmpty { return }
        tag(field, 2)
        varint(UInt64(value.utf8.count))
        bytes += value.utf8
    }

    mutating func bool(_ field: Int, _ value: Bool) { if value { tag(field, 0); varint(1) } }
    mutating func int32(_ field: Int, _ value: Int32) { if value != 0 { tag(field, 0); varint(UInt64(bitPattern: Int64(value))) } }
    mutating func int64(_ field: Int, _ value: Int64) { if value != 0 { tag(field, 0); varint(UInt64(bitPattern: value)) } }
    mutating func uint32(_ field: Int, _ value: UInt32) { if value != 0 { tag(field, 0); varint(UInt64(value)) } }
    mutating func uint64(_ field: Int, _ value: UInt64) { if value != 0 { tag(field, 0); varint(value) } }

    mutating func enumValue<T: ProtoEnum>(_ field: Int, _ value: T) {
        tag(field, 0)
        varint(UInt64(bitPattern: Int64(value.rawValue)))
    }

    mutating func message<T: ProtoMessage>(_ field: Int, _ value: T) {
        var w = ProtoWriter()
        value.write(to: &w)
        tag(field, 2)
        varint(UInt64(w.bytes.count))
        bytes += w.bytes
    }

    mutating func empty(_ field: Int) {
        tag(field, 2)
        varint(0)
    }

    private mutating func tag(_ field: Int, _ wire: Int) { varint(UInt64(field << 3 | wire)) }

    private mutating func varint(_ value: UInt64) {
        var value = value
        while value >= 0x80 {
            bytes.append(UInt8(value & 0x7f) | 0x80)
            value >>= 7
        }
        bytes.append(UInt8(value))
    }
}
