package computer.telephone.core.client

import app.cash.turbine.test
import computer.telephone.harness.golden.decodeHex
import computer.telephone.harness.golden.readLines
import computer.telephone.harness.golden.readWire
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.runTest
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

private object Transport : CoreTransport {
    override suspend fun call(
        method: String,
        request: ByteArray,
    ): ByteArray {
        assertEquals("/core.v1.ChatService/Send", method)
        assertEquals("hi", SendRequest.read(ProtoReader(request)).text)
        return readWire("refused")
    }

    override fun subscribe(
        method: String,
        request: ByteArray,
    ): Flow<ByteArray> = flowOf(readWire("changes"))
}

class WireTest {
    @Test
    fun sendDecodesTheCoresAnswer() =
        runTest {
            val answer = CoreAPIClient(Transport).send(SendRequest(chatKey = "c", text = "hi"))
            assertEquals(SendResponse.Refused(SendRefusal.TOO_LONG), answer)
            assertContentEquals(readWire("refused"), encode(SendResponse.Refused(SendRefusal.TOO_LONG), SendResponse))
        }

    // The golden's update inserts "a" after "b", then removes "b": only applied in order does it leave just "a".
    @Test
    fun observedChangesApplyInOrder() =
        runTest {
            val start =
                listOf(
                    TimelineRow(
                        key = "b",
                        sentAt = Instant.now(),
                        status = MessageStatus.READ,
                        quote = TimelineRow.Quote.Empty,
                        memory = MemoryMark.NONE,
                        run = RunPosition.ALONE,
                        summary = MessageSummary(mediaKind = MediaKind.NONE, kind = RowKind.MESSAGE),
                        kind = RowKind.MESSAGE,
                    ),
                )
            val a =
                TimelineRow(
                    key = "a",
                    senderName = "A",
                    fromMe = true,
                    sentAt = Instant.ofEpochSecond(1234, 5),
                    status = MessageStatus.SENT,
                    quote = TimelineRow.Quote.Empty,
                    memory = MemoryMark.NONE,
                    run = RunPosition.ALONE,
                    summary = MessageSummary(fromMe = true, mediaKind = MediaKind.NONE, kind = RowKind.MESSAGE),
                    kind = RowKind.MESSAGE,
                )
            CoreAPIClient(Transport).observeTimeline(ObserveTimelineRequest(chatKey = "c")).test {
                assertEquals(listOf(a), awaitItem().applyTo(start))
                awaitComplete()
            }
        }

    // Each of the core's diffs in the golden, applied to the rows before, gives the rows after: the core's Diff is held
    // to this applyTo, the one the screens use.
    @Test
    fun eachDiffOfTheCoreTurnsTheRowsBeforeIntoTheRowsAfter() {
        fun decodeResponse(hex: String) = ObserveTimelineResponse.read(ProtoReader(decodeHex(hex)))
        val cases = readLines("diff.txt")
        assertTrue(cases.isNotEmpty())
        for (case in cases) {
            val (before, update, after) = case.drop(1).map(::decodeResponse)
            assertEquals(after.rows, observed(update).applyTo(before.rows), case[0])
        }
    }

    // The golden's stream is two messages after their lengths, as Go's protodelim writes them: the changes update, then
    // the time zone answer. A stream cut short of its last length fails.
    @Test
    fun aDelimitedStreamSplitsIntoItsMessages() {
        val stream = readWire("delimited")
        val messages = delimited(stream)
        assertEquals(2, messages.size)
        assertContentEquals(readWire("changes"), messages[0])
        assertContentEquals(readWire("time_zone"), messages[1])
        assertFailsWith<CoreAPIException.Malformed> { delimited(stream.copyOf(stream.size - 1)) }
    }

    @Test
    fun aChangeOutsideTheRowsFailsDecoding() {
        val response = ObserveTimelineResponse(changes = listOf(RowChange.Update(row = 0)))
        assertFailsWith<CoreAPIException.Malformed> { observed(response) }
    }

    @Test
    fun aMissingEnumOrCaseFailsDecoding() {
        val missing =
            assertFailsWith<CoreAPIException.Malformed> {
                SendResponse.read(ProtoReader(readWire("refused_no_reason")))
            }
        assertEquals("missing core.v1.SendResponse.Refused.reason", missing.message)
        val unknownReason = readWire("refused_unknown_reason")
        assertFailsWith<CoreAPIException.Malformed> { SendResponse.read(ProtoReader(unknownReason)) }
        assertFailsWith<CoreAPIException.Malformed> { SendResponse.read(ProtoReader(ByteArray(0))) }
    }

    @Test
    fun everyImportStateDecodesWithItsReason() {
        val bytes = readWire("setup_imports")
        val response = ObserveSetupResponse.read(ProtoReader(bytes))
        assertTrue(response.snapshot)
        val row = response.rows.single()
        assertEquals(SetupScreen.IMPORTING, row.screen)
        val receiving = SetupImportPhase.RECEIVING
        val none = SetupStuckReason.NONE
        assertEquals(
            listOf(SetupImportPhase.WAITING, receiving, receiving, SetupImportPhase.IMPORTED),
            row.imports.map { it.phase },
        )
        assertEquals(listOf(0, 4, 4, 7), row.imports.map { it.chats })
        assertEquals(listOf(0, 9, 9, 14), row.imports.map { it.messages })
        assertEquals(listOf(false, false, true, false), row.imports.map { it.stuck })
        assertEquals(listOf(none, none, SetupStuckReason.PHONE_QUIET, none), row.imports.map { it.reason })
        assertContentEquals(bytes, encode(response, ObserveSetupResponse))
    }

    // An optional message the core leaves out decodes as null and writes nothing.
    @Test
    fun aChatWithNoActivityDecodesWithNoTime() {
        val row = InboxRow.read(ProtoReader(readWire("inbox_row_no_activity")))
        assertNull(row.lastActivityAt)
        assertEquals("a", row.key)
        assertContentEquals(readWire("inbox_row_no_activity"), encode(row, InboxRow))
    }

    // The empty list a fold starts from is never emitted: the first list is the core's first snapshot, and each update
    // after it folds into the list so far.
    @Test
    fun foldedRowsStartAtTheFirstSnapshot() =
        runTest {
            data class Row(
                override val key: String,
            ) : ObservedRow
            val updates: Flow<Observed<Row>> =
                flowOf(
                    Observed.Snapshot(listOf(Row("a"))),
                    Observed.Changes(listOf(Row("b")), listOf(RowChange.Insert(row = 0, afterKey = "a"))),
                )
            updates.foldRows().test {
                assertEquals(listOf(Row("a")), awaitItem())
                assertEquals(listOf(Row("a"), Row("b")), awaitItem())
                awaitComplete()
            }
        }

    // The decoder meets the failure just after it gives the snapshot, while the collector's resumption with it waits in
    // its queue, as a resumption on Main waits on a device: the collector still takes the snapshot, and then the
    // failure.
    @Test
    fun aFailureReachesTheCollectorBehindTheRowsBeforeIt() =
        runTest {
            data class Row(
                override val key: String,
            ) : ObservedRow
            val updates: Flow<Observed<Row>> =
                flow {
                    emit(Observed.Snapshot(listOf(Row("a"))))
                    error("the core stopped")
                }
            val taken = mutableListOf<String>()

            updates.collectRows(
                StandardTestDispatcher(testScheduler),
                onRows = { rows -> taken += rows.joinToString { it.key } },
                onFailure = { taken += "failed" },
            )

            assertEquals(listOf("a", "failed"), taken)
        }
}
