package computer.telephone.design.system

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.offset
import computer.telephone.core.client.ReplyOption
import computer.telephone.core.client.TimelineRow
import kotlin.math.roundToInt

// ReplySheet takes over from a suggestion group, with the composer still under it (SU-3): the message, any real reply,
// three options each with the line that says where it came from, and the Ask field, which asks for options of the
// person's own. A tap on its grabber or on the message shrinks it into the reply strip (actions.onCollapse); a tap on
// an option fills the composer (actions.onInsert). Its panel is the bubble step, its options the reply step, as the
// group's are. While choices' options are still arriving (null), their rows are skeletons at their final size. It keeps
// Count.skeletonOptions slots whatever the count, a slot no option fills standing empty at a row's size, so nothing
// changes height as they arrive (CH-12).
//
// The sheet keeps to the room its screen offers it, the room between the conversation bar and the composer, so the
// composer stays in view whatever it answers: the message takes at most Count.sheetMessageLines lines, a real reply its
// quote's one, and once the options outgrow what the room leaves them they scroll inside the sheet, with the message
// above and Ask below them where they are, fading at their foot.
//
// A drag down shrinks the sheet to its small size, the message, its first option and Ask, and the same drag then goes
// on to scroll its options (SheetDrag); a drag up gives the sheet its height back before the options scroll on. A drag
// that ends past both, Layout.sheetCollapseDrag down in all, shrinks it into the reply strip (actions.onCollapse).
// Under LocalSheetShrunk it starts at its small size, as the board draws it. message is the message's row as the core
// gives it, whose real reply (TimelineRow.realReply) the sheet draws as a quote, and time its time as the timeline
// formats it; choices' options are the row's own, or Ask's.
@Composable
fun ReplySheet(
    message: TimelineRow,
    time: String,
    choices: ReplyChoices,
    actions: ReplyActions,
    modifier: Modifier = Modifier,
) {
    val options = choices.options
    val colors = TelephoneTheme.colors
    val scroll = rememberScrollState()
    val drag = rememberSheetDrag(actions.onCollapse)
    SheetColumn(
        drag = drag,
        modifier =
            modifier
                .nestedScroll(drag.connection)
                .background(
                    colors.surfaceConversationBubble,
                    RoundedCornerShape(topStart = Tokens.Radius.sheet, topEnd = Tokens.Radius.sheet),
                ).padding(start = Tokens.Space.x1_5, end = Tokens.Space.x1_5, bottom = Tokens.Space.x3),
        header = {
            SheetHeader(
                message,
                time,
                actions.onCollapse,
                Modifier.draggable(
                    rememberDraggableState { drag.dragHeader(it, scroll) },
                    Orientation.Vertical,
                    onDragStopped = { drag.onRelease() },
                ),
            )
        },
        options = {
            Column(
                Modifier
                    .fadeDown(Tokens.Layout.sheetOptionsFade) { scroll.canScrollForward }
                    .verticalScroll(scroll)
                    .padding(top = Tokens.Space.x0_5),
                verticalArrangement = Arrangement.spacedBy(Tokens.Space.x0_5),
            ) {
                val skeleton = ReplyOption(SKELETON_REPLY, SKELETON_MEMORIES)
                Skeleton(active = options == null) {
                    val rows = options ?: List(Tokens.Count.skeletonOptions) { skeleton }
                    rows.forEachIndexed { index, option ->
                        val first = if (index == 0) Modifier.onSizeChanged { drag.firstRow = it.height } else Modifier
                        OptionRow(option, last = index == rows.lastIndex, actions, first)
                    }
                }
                // The slots no option fills, each a row's size and out of sight.
                Skeleton(active = true) {
                    repeat(Tokens.Count.skeletonOptions - (options?.size ?: Tokens.Count.skeletonOptions)) {
                        OptionRow(skeleton, last = false, actions, Modifier.alpha(0f))
                    }
                }
            }
        },
        ask = { AskField(choices.ask) },
    )
}

// What the reply sheet offers: its options, null while they are still arriving, and the Ask field's words, which ask
// for options of the person's own (SU-3).
class ReplyChoices(
    val options: List<ReplyOption>?,
    val ask: TextFieldState,
)

// The Ask field at the sheet's foot, holding ask's words.
@Composable
private fun AskField(ask: TextFieldState) {
    TextField(
        state = ask,
        modifier =
            Modifier
                .fillMaxWidth()
                .heightIn(min = Tokens.Size.hit)
                .padding(top = Tokens.Space.x2 + Tokens.Space.x0_5),
        textStyle = Tokens.Typography.body,
        placeholder = { Text(stringResource(R.string.ds_ask), style = Tokens.Typography.body) },
        lineLimits = TextFieldLineLimits.SingleLine,
        shape = CircleShape,
        colors = quietFieldColors(TelephoneTheme.colors.surfaceConversationReply),
    )
}

// The sheet's head, which stays put while the options scroll: the grabber, the message held to its lines, and any real
// reply. A tap on the grabber or the message shrinks the sheet (onCollapse). The two are one target, which TalkBack
// reads as the message: apart, each is under the 48 dp a touch target needs, and they sit too close for either to grow
// to it.
@Composable
private fun SheetHeader(
    message: TimelineRow,
    time: String,
    onCollapse: () -> Unit,
    modifier: Modifier,
) {
    val gap = Arrangement.spacedBy(Tokens.Space.x0_5)
    Column(modifier, verticalArrangement = gap) {
        Column(
            Modifier.clickable(
                onClickLabel = stringResource(R.string.ds_show_fewer),
                role = Role.Button,
                onClick = onCollapse,
            ),
            verticalArrangement = gap,
        ) {
            Grabber()
            MessageBody(
                message,
                time,
                place = BodyPlace.Sheet,
                modifier =
                    Modifier.padding(
                        start = Tokens.Layout.bubblePadH - Tokens.Space.x1_5,
                        end = Tokens.Layout.bubblePadH - Tokens.Space.x1_5,
                        bottom = Tokens.Layout.bubblePadV,
                    ),
            )
        }
        message.realReply?.let { Quote(it, on = QuoteSurface.Bubble, modifier = Modifier.fillMaxWidth()) }
    }
}

// The sheet's three parts in the height its constraints bound it to, top to bottom: Ask at its own height first, so it
// is always whole; the header in what is left, cut at its foot if even that is short; and the options, at their own
// height while the rest holds them, and otherwise in the rest, where they scroll, fading at their foot while more of
// them is below. The options give up what the drag has taken (drag.shrink), down to their first row and the fade's
// depth under it (Layout.sheetOptionsFade), so that row ends above the fade.
@Composable
private fun SheetColumn(
    drag: SheetDrag,
    modifier: Modifier,
    header: @Composable () -> Unit,
    options: @Composable () -> Unit,
    ask: @Composable () -> Unit,
) {
    Layout(
        contents = listOf({ Box(Modifier.clipToBounds()) { header() } }, options, ask),
        modifier = modifier,
    ) { (headerSlot, optionsSlot, askSlot), constraints ->
        val free = constraints.copy(minHeight = 0)
        val placedAsk = askSlot.single().measure(free)
        val placedHeader = headerSlot.single().measure(free.offset(vertical = -placedAsk.height))
        val room = free.offset(vertical = -(placedAsk.height + placedHeader.height))
        val own = optionsSlot.single().maxIntrinsicHeight(room.maxWidth)
        val natural = if (room.hasBoundedHeight) minOf(own, room.maxHeight) else own
        val small = drag.firstRow + (Tokens.Space.x0_5 + Tokens.Layout.sheetOptionsFade).roundToPx()
        drag.limit = (natural - small).coerceAtLeast(0)
        val placedOptions =
            optionsSlot.single().measure(room.copy(maxHeight = natural - drag.measureSheetShrinkPx()))
        val height =
            (placedHeader.height + placedOptions.height + placedAsk.height)
                .coerceIn(constraints.minHeight, constraints.maxHeight)
        val widest = maxOf(placedHeader.width, placedOptions.width, placedAsk.width)
        val width = widest.coerceIn(constraints.minWidth, constraints.maxWidth)
        layout(width, height) {
            placedHeader.placeRelative(0, 0)
            placedOptions.placeRelative(0, placedHeader.height)
            placedAsk.placeRelative(0, height - placedAsk.height)
        }
    }
}

// How far a drag has shrunk the reply sheet, in pixels, and how far it can (limit, which its layout sets): down to its
// small size, where its options keep their first row and the fade under it. A drag down takes from the sheet first, and
// the options' scroll gets what is left; a drag up gives the sheet its height back first. The options' scroll state
// stays the only writer of their position: the nested scroll hands it the rest of a drag on them, and the header's drag
// its own rest.
//
// It also keeps the drag's travel, down less up, and how far it has gone past both the sheet and the scroll (over),
// which a drag up gives back first. A drag that ends with some over and a travel of the collapse distance collapses the
// sheet (release). A fling travels nothing: only the person's own drag counts.
@Stable
internal class SheetDrag(
    shrunk: Boolean,
) {
    var shrink by mutableFloatStateOf(if (shrunk) Float.MAX_VALUE else 0f)
        private set
    var firstRow by mutableIntStateOf(0)
    var limit = 0

    fun measureSheetShrinkPx(): Int = shrink.coerceIn(0f, limit.toFloat()).roundToInt()

    private var travel = 0f
    private var over = 0f

    // What the sheet does when a drag on it ends; the sheet sets it.
    var onRelease: () -> Unit = {}

    // A drag by dy pixels (down is positive), before the options' scroll gets it: it counts toward the travel, and a
    // drag up gives back what went over first. Returns what it took, over's and the sheet's.
    fun takeBeforeScroll(dy: Float): Float {
        travel += dy
        val back = if (dy < 0) maxOf(dy, -over) else 0f
        over += back
        return back + take(dy - back)
    }

    // What is left of a drag down once the sheet and the options' scroll have taken theirs, which goes over. Returns
    // it, all taken, so the options draw no overscroll at their top; a drag up's rest stays theirs, for their foot's.
    fun takeAfterScroll(left: Float): Float {
        if (left <= 0) return 0f
        over += left
        return left
    }

    // A drag by dy pixels on the header, which no scroll hands on: the sheet takes its part, then the options' scroll.
    fun dragHeader(
        dy: Float,
        scroll: ScrollState,
    ) {
        val rest = dy - takeBeforeScroll(dy)
        takeAfterScroll(rest + scroll.dispatchRawDelta(-rest))
    }

    // Whether the drag that just ended collapses the sheet: past the sheet and the scroll, and collapse pixels down in
    // all. It starts the next drag from nothing.
    fun release(collapse: Float): Boolean {
        val collapses = over > 0 && travel >= collapse
        travel = 0f
        over = 0f
        return collapses
    }

    // Takes what it can of a drag by dy pixels (down is positive) from the sheet's height, and returns what it took.
    fun take(dy: Float): Float {
        val now = shrink.coerceIn(0f, limit.toFloat())
        val taken = dy.coerceIn(-now, limit - now)
        shrink = now + taken
        return taken
    }

    val connection =
        object : NestedScrollConnection {
            override fun onPreScroll(
                available: Offset,
                source: NestedScrollSource,
            ): Offset =
                if (source != NestedScrollSource.UserInput) Offset.Zero else Offset(0f, takeBeforeScroll(available.y))

            override fun onPostScroll(
                consumed: Offset,
                available: Offset,
                source: NestedScrollSource,
            ): Offset =
                if (source != NestedScrollSource.UserInput) Offset.Zero else Offset(0f, takeAfterScroll(available.y))

            override suspend fun onPreFling(available: Velocity): Velocity {
                onRelease()
                return Velocity.Zero
            }
        }
}

// The sheet's drag, which collapses it through onCollapse when a drag ends past its small size and the collapse
// distance (Layout.sheetCollapseDrag). Under LocalSheetShrunk it starts at the small size.
@Composable
private fun rememberSheetDrag(onCollapse: () -> Unit): SheetDrag {
    val shrunk = LocalSheetShrunk.current
    val collapseAt = with(LocalDensity.current) { Tokens.Layout.sheetCollapseDrag.toPx() }
    val drag = remember { SheetDrag(shrunk) }
    drag.onRelease = { if (drag.release(collapseAt)) onCollapse() }
    return drag
}

// Whether a reply sheet starts at its small size, as if dragged there: the board's way to draw that state.
internal val LocalSheetShrunk = staticCompositionLocalOf { false }

// The sheet's own grabber, which shrinks it into the strip on a tap, with the message (SheetHeader).
@Composable
private fun Grabber() {
    Box(
        Modifier
            .fillMaxWidth()
            .height(Tokens.Size.hit / 2),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier
                .size(width = Tokens.Space.x8, height = Tokens.Space.x1)
                .background(TelephoneTheme.colors.textTertiary, CircleShape),
        )
    }
}

// One option. Inside an active Skeleton it stands for one still arriving: its words a bar, its mark out of sight.
@Composable
private fun OptionRow(
    option: ReplyOption,
    last: Boolean,
    actions: ReplyActions,
    modifier: Modifier = Modifier,
) {
    val colors = TelephoneTheme.colors
    val placeholder = skeletonActive()
    val em =
        with(LocalDensity.current) {
            Tokens.Typography.caption.fontSize
                .toDp()
        }
    Column(
        modifier
            .fillMaxWidth()
            .clip(replyRowShape(last))
            .background(colors.surfaceConversationReply)
            .clickable(enabled = !placeholder, role = Role.Button) { actions.onInsert(option.text) }
            .padding(horizontal = Tokens.Space.x3, vertical = Tokens.Space.x2),
        verticalArrangement = Arrangement.spacedBy(Tokens.Space.x0_5),
    ) {
        SkeletonText(option.text, Tokens.Typography.body, colors.textPrimary)
        Row(
            horizontalArrangement = Arrangement.spacedBy(Tokens.Space.x1),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(
                Symbols.autoAwesome,
                contentDescription = null,
                tint = colors.textSecondary,
                modifier = Modifier.size(em).alpha(if (placeholder) 0f else 1f),
            )
            SkeletonText(sourceLine(option), Tokens.Typography.caption, colors.textSecondary)
        }
    }
}

// The line that says where an option came from ("From 2 memories · Family"), in this app's words from the core's count
// and Space name, and with no Space where the option names none.
@Composable
private fun sourceLine(option: ReplyOption): String {
    val memories =
        pluralStringResource(R.plurals.ds_from_memories, option.memoryCount, formatCount(option.memoryCount))
    return if (option.spaceName.isEmpty()) {
        memories
    } else {
        stringResource(R.string.ds_memories_in_space, memories, option.spaceName)
    }
}

// What the sheet shows while its options arrive: Count.skeletonOptions rows, each with a typical source line.
private const val SKELETON_MEMORIES = 2

@BoardPreviews
@Composable
private fun ReplySheetPreview() {
    val actions = ReplyActions(onInsert = {})
    Board(Page.Conversation) {
        Sample("Three options, each with where it came from") {
            ReplySheet(
                makeSampleRow("Are we still on for lunch tomorrow?"),
                "09:38",
                ReplyChoices(LUNCH_OPTIONS, rememberTextFieldState()),
                actions,
            )
        }
        Sample("A real reply, and the options still arriving") {
            ReplySheet(
                makeSampleRow("Can someone pick up the cake?").copy(
                    senderName = "Daniel",
                    realReply = makeSampleSummary("I'll get it on the way", fromMe = true),
                ),
                "18:06",
                ReplyChoices(
                    options = null,
                    rememberTextFieldState("make it shorter"),
                ),
                actions,
            )
        }
        Sample("A long message in the conversation: four lines of it, the options scrolling and fading above Ask") {
            LongSheetInConversation(actions)
        }
        Sample("Words that end flush on the fourth line: whole, the time on a line of its own") {
            ReplySheet(
                makeSampleRow(FLUSH_MESSAGE),
                "18:06",
                ReplyChoices(listOf(makeSampleOption("Yes! 12:15 at the usual place?")), rememberTextFieldState()),
                actions,
            )
        }
        Sample("Dragged down to its small size: the message, the first option and Ask, the rest scrolling under it") {
            CompositionLocalProvider(LocalSheetShrunk provides true) {
                ReplySheet(
                    makeSampleRow("Are we still on for lunch tomorrow?"),
                    "09:38",
                    ReplyChoices(LUNCH_OPTIONS, rememberTextFieldState()),
                    actions,
                )
            }
        }
        Sample("One option: the two slots it leaves kept empty, at a row's size") {
            ReplySheet(
                makeSampleRow("Which day works for you?"),
                "11:02",
                ReplyChoices(
                    listOf(ReplyOption("Saturday morning works for me", memoryCount = 1, spaceName = "Family")),
                    rememberTextFieldState(),
                ),
                actions,
            )
        }
    }
}

// The long message's sheet as the conversation lays it out, in the phone's room: the timeline's end, the sheet and the
// composer.
@Composable
private fun LongSheetInConversation(actions: ReplyActions) {
    ConversationColumn(
        timeline = {
            LazyColumn(
                reverseLayout = true,
                contentPadding =
                    PaddingValues(horizontal = Tokens.Layout.screenMarginList, vertical = Tokens.Space.x2),
            ) {
                item { Bubble(makeSampleRow("OK", fromMe = true), "18:07") }
            }
        },
        reply = {
            ReplySheet(
                makeSampleRow(LONG_MESSAGE).copy(senderName = "Daniel"),
                "18:06",
                ReplyChoices(
                    listOf(
                        ReplyOption("Yes, let's do Saturday at ten by the lake", memoryCount = 2, spaceName = "Family"),
                        ReplyOption("I'll bring the cake and the candles", memoryCount = 1, spaceName = "Family"),
                        ReplyOption("Can we talk about it tonight?", memoryCount = 3, spaceName = "Family"),
                    ),
                    rememberTextFieldState(),
                ),
                actions,
            )
        },
        composer = { Composer(rememberTextFieldState(), onAttach = {}, onSend = {}) },
        modifier = Modifier.height(PHONE_ROOM),
    )
}

// The options the lunch question's samples offer.
private val LUNCH_OPTIONS =
    listOf(
        ReplyOption("Yes! 12:15 at the usual place?", memoryCount = 2, spaceName = "Family"),
        ReplyOption("Can we push it to Friday instead?", memoryCount = 1, spaceName = "Family"),
        ReplyOption("Yes, I'll book the place near the station", memoryCount = 3, spaceName = "Family"),
    )

// A message whose words end flush on the sheet's fourth line on an iPhone, with no room left there for its time.
private const val FLUSH_MESSAGE =
    "Are we still on for lunch tomorrow? I can do any time after twelve, but I need to be back by two for the call " +
        "with the bank about the flat, so somewhere near the office would be best for me"

// A message far longer than the sheet shows of it.
private const val LONG_MESSAGE =
    "So here is the plan for Saturday, as far as I have it. We meet at the station at nine, take the train to the " +
        "lake, and walk round to the café on the far side, which opens at ten. Ana brings the blanket, Ben the " +
        "games, and I'll have the tickets on my phone. If it rains we go to the museum instead and have lunch " +
        "there. Mum wants to know whether anyone can bring the cake, because she can't carry it on the train, and " +
        "whether we should book the table by the window again, like last year. Let me know by Thursday evening."
