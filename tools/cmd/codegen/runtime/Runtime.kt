// The runtime every generated file shares: the transport, Observed<Row> and deep links. Wire.kt is the codec.

package computer.telephone.core.client

import java.net.URLDecoder
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.runningFold

// CoreTransport carries encoded calls to the core: the gomobile binding in the app, or a double in tests.
interface CoreTransport {
    // Runs a unary method and returns its encoded answer.
    suspend fun call(method: String, request: ByteArray): ByteArray

    // Runs a streaming method, emitting each encoded update until the core ends it or the collector stops.
    fun subscribe(method: String, request: ByteArray): Flow<ByteArray>
}

// CoreAPIException is a failure at the API boundary, never a domain outcome: those are cases of each response.
sealed class CoreAPIException(message: String) : Exception(message) {
    // An answer, or a call of the core to the app, could not be decoded: the core and the app were built from different
    // schemas.
    class Malformed(what: String) : CoreAPIException(what)

    // A fake's function was not set.
    class Unimplemented(method: String) : CoreAPIException(method)
}

// ObservedRow is a row of an observed query, identified by its key for its whole life.
interface ObservedRow {
    val key: String
}

// ObservedResponse is an observed query's response, in the shape core.v1.RowChange describes.
interface ObservedResponse<out Row : ObservedRow> {
    val snapshot: Boolean
    val rows: List<Row>
    val changes: List<RowChange>
}

// Observed is one update of an observed query: the whole list, or changes to apply in order, whose inserts and
// updates take their row from rows by index.
sealed interface Observed<out Row : ObservedRow> {
    data class Snapshot<Row : ObservedRow>(val rows: List<Row>) : Observed<Row>

    data class Changes<Row : ObservedRow>(val rows: List<Row>, val changes: List<RowChange>) : Observed<Row>
}

// Applies the update to list, the list the previous updates built, and returns the new list.
fun <Row : ObservedRow> Observed<Row>.applyTo(list: List<Row>): List<Row> = when (this) {
    is Observed.Snapshot -> rows
    is Observed.Changes -> list.toMutableList().also { out ->
        for (change in changes) {
            when (change) {
                is RowChange.Insert -> out.add(position(out, change.afterKey), rows[change.row])
                is RowChange.Update -> out[index(out, rows[change.row].key)] = rows[change.row]
                is RowChange.Remove -> out.removeAt(index(out, change.key))
                is RowChange.Move -> {
                    val row = out.removeAt(index(out, change.key))
                    out.add(position(out, change.afterKey), row)
                }
            }
        }
    }
}

// foldRows is the rows of an observed query, each time they change. The empty list it starts from is never emitted, so
// the first list is the core's first snapshot, complete.
fun <Row : ObservedRow> Flow<Observed<Row>>.foldRows(): Flow<List<Row>> =
    runningFold(null as List<Row>?) { rows, update -> update.applyTo(rows.orEmpty()) }.filterNotNull()

// collectRows hands onRows the rows of an observed query each time they change, folded on decoding, so a snapshot of
// thousands of rows costs the collector's thread nothing. A failure reaches onFailure behind the lists before it: thrown
// on decoding instead, it would cancel the collector ahead of a list it had not yet taken.
suspend fun <Row : ObservedRow> Flow<Observed<Row>>.collectRows(
    decoding: CoroutineDispatcher,
    onRows: (List<Row>) -> Unit,
    onFailure: () -> Unit,
) {
    foldRows()
        .map { rows -> Result.success(rows) }
        .catch { failure -> emit(Result.failure(failure)) }
        .flowOn(decoding)
        .collect { folded -> folded.fold(onRows) { onFailure() } }
}

private fun index(rows: List<ObservedRow>, key: String): Int =
    rows.indexOfFirst { it.key == key }.also { check(it >= 0) { "a change names a row the list does not hold" } }

private fun position(rows: List<ObservedRow>, after: String): Int = if (after.isEmpty()) 0 else index(rows, after) + 1

// observed takes an update from its response, failing on a change whose row index is out of range.
internal fun <Row : ObservedRow> observed(response: ObservedResponse<Row>): Observed<Row> {
    if (response.snapshot) return Observed.Snapshot(response.rows)
    for (change in response.changes) {
        val index = when (change) {
            is RowChange.Insert -> change.row
            is RowChange.Update -> change.row
            is RowChange.Remove, is RowChange.Move -> continue
        }
        if (index !in response.rows.indices) throw CoreAPIException.Malformed("core.v1.RowChange row")
    }
    return Observed.Changes(response.rows, response.changes)
}

internal suspend fun <Req, Res> CoreTransport.unary(method: String, request: Req, req: ProtoCodec<Req>, res: ProtoCodec<Res>): Res =
    res.read(ProtoReader(call(method, encode(request, req))))

internal fun <Req, Row : ObservedRow, Res : ObservedResponse<Row>> CoreTransport.observe(
    method: String,
    request: Req,
    req: ProtoCodec<Req>,
    res: ProtoCodec<Res>,
): Flow<Observed<Row>> = subscribe(method, encode(request, req)).map { observed(res.read(ProtoReader(it))) }

// DeepLink escapes and splits deep-link paths. A path is percent-encoded, as Uri.getEncodedPath gives it. A segment
// keeps RFC 3986's unreserved characters and encodes every other UTF-8 byte as %XX, exactly as Swift's DeepLink does.
internal object DeepLink {
    private const val UNRESERVED = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~"

    fun escape(segment: String): String = buildString {
        for (byte in segment.encodeToByteArray()) {
            val b = byte.toInt() and 0xff
            if (b < 0x80 && b.toChar() in UNRESERVED) append(b.toChar()) else append("%%%02X".format(b))
        }
    }

    fun segments(path: String): List<String> =
        path.split("/").filter { it.isNotEmpty() }.map { URLDecoder.decode(it.replace("+", "%2B"), "UTF-8") }
}
