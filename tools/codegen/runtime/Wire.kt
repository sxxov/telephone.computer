// The protobuf wire codec the generated types use: no protobuf runtime, only the shapes schema/ uses.

package computer.telephone.core.client

import java.io.ByteArrayOutputStream
import java.time.Instant

internal fun <T> encode(value: T, codec: ProtoCodec<T>): ByteArray = ProtoWriter().also { codec.write(it, value) }.bytes()

internal fun <T : Any> required(value: T?, field: String): T = value ?: throw CoreAPIException.Malformed("missing $field")

// delimited splits a stream of messages, each after its length as a varint, as Go's protodelim writes them: each
// message's bytes in order, for its codec or a transport to read. A length past the stream's end fails as Malformed.
fun delimited(bytes: ByteArray): List<ByteArray> {
    val r = ProtoReader(bytes)
    return buildList { while (!r.atEnd()) add(r.lengthDelimited()) }
}

// ProtoCodec reads and writes one type in the protobuf wire format. Only generated code uses it.
interface ProtoCodec<T> {
    fun read(r: ProtoReader): T

    fun write(w: ProtoWriter, value: T)
}

// ProtoEnum is a closed enum's wire number.
interface ProtoEnum {
    val number: Int
}

internal object TimestampCodec : ProtoCodec<Instant> {
    override fun read(r: ProtoReader): Instant {
        var seconds = 0L
        var nanos = 0
        while (true) {
            val tag = r.next() ?: break
            when (tag ushr 3) {
                1 -> seconds = r.int64()
                2 -> nanos = r.int32()
                else -> r.skip(tag)
            }
        }
        return Instant.ofEpochSecond(seconds, nanos.toLong())
    }

    override fun write(w: ProtoWriter, value: Instant) {
        w.int64(1, value.epochSecond)
        w.int32(2, value.nano)
    }
}

// ProtoReader decodes the protobuf wire format the core's Go types encode.
class ProtoReader internal constructor(private val bytes: ByteArray, private var pos: Int, private val end: Int) {
    internal constructor(bytes: ByteArray) : this(bytes, 0, bytes.size)

    // The next field's tag, or null at the end.
    fun next(): Int? = if (pos >= end) null else varint().toInt()

    fun skip(tag: Int) {
        when (tag and 7) {
            0 -> varint()
            1 -> advance(8)
            2 -> advance(length())
            5 -> advance(4)
            else -> throw CoreAPIException.Malformed("wire type ${tag and 7}")
        }
    }

    fun string(): String {
        val n = length()
        return String(bytes, pos, n, Charsets.UTF_8).also { pos += n }
    }

    fun bool(): Boolean = varint() != 0L

    fun int32(): Int = varint().toInt()

    fun int64(): Long = varint()

    fun uint32(): Int = varint().toInt()

    fun uint64(): Long = varint()

    fun <T : ProtoEnum> enumValue(entries: List<T>): T {
        val n = int32()
        return entries.firstOrNull { it.number == n } ?: throw CoreAPIException.Malformed("enum value $n")
    }

    fun <T> message(codec: ProtoCodec<T>): T {
        val n = length()
        return codec.read(ProtoReader(bytes, pos, pos + n)).also { pos += n }
    }

    internal fun atEnd(): Boolean = pos >= end

    // The bytes after a length: a message field's, or one message of a delimited stream.
    internal fun lengthDelimited(): ByteArray {
        val n = length()
        return bytes.copyOfRange(pos, pos + n).also { pos += n }
    }

    private fun varint(): Long {
        var value = 0L
        var shift = 0
        while (shift < 64 && pos < end) {
            val byte = bytes[pos++].toInt()
            value = value or ((byte and 0x7f).toLong() shl shift)
            if (byte and 0x80 == 0) return value
            shift += 7
        }
        throw CoreAPIException.Malformed("varint")
    }

    private fun length(): Int {
        val n = varint()
        if (n < 0 || n > end - pos) throw CoreAPIException.Malformed("length")
        return n.toInt()
    }

    private fun advance(n: Int) {
        if (n > end - pos) throw CoreAPIException.Malformed("fixed")
        pos += n
    }
}

// ProtoWriter encodes the protobuf wire format, leaving out zero scalars as proto3 does.
class ProtoWriter internal constructor() {
    private val out = ByteArrayOutputStream()

    internal fun bytes(): ByteArray = out.toByteArray()

    fun string(field: Int, value: String) {
        if (value.isEmpty()) return
        val b = value.toByteArray(Charsets.UTF_8)
        tag(field, 2)
        varint(b.size.toLong())
        out.write(b)
    }

    fun bool(field: Int, value: Boolean) {
        if (value) {
            tag(field, 0)
            varint(1)
        }
    }

    fun int32(field: Int, value: Int) = int64(field, value.toLong())

    fun int64(field: Int, value: Long) {
        if (value != 0L) {
            tag(field, 0)
            varint(value)
        }
    }

    fun uint32(field: Int, value: Int) = int64(field, value.toLong() and 0xffffffffL)

    fun uint64(field: Int, value: Long) = int64(field, value)

    fun enumValue(field: Int, value: ProtoEnum) {
        tag(field, 0)
        varint(value.number.toLong())
    }

    fun <T> message(field: Int, value: T, codec: ProtoCodec<T>) {
        val b = encode(value, codec)
        tag(field, 2)
        varint(b.size.toLong())
        out.write(b)
    }

    fun empty(field: Int) {
        tag(field, 2)
        varint(0)
    }

    private fun tag(field: Int, wire: Int) = varint((field shl 3 or wire).toLong())

    private fun varint(value: Long) {
        var v = value
        while (v and 0x7fL.inv() != 0L) {
            out.write(((v and 0x7f) or 0x80).toInt())
            v = v ushr 7
        }
        out.write(v.toInt())
    }
}
