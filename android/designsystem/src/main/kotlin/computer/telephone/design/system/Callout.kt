package computer.telephone.design.system

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics

// Callout is an explanation set apart from the page (R-10): one shape for every notice and hint in a flow. A raised
// card, lighter than the page (R-1), with the tone's symbol, an optional title, the words, and one quiet action in the
// words' column. On a host already raised, such as a list's container, nothing is lighter to stand on, so it is set in
// instead, on the inset fill the ladder gives a raised group. A change of its words is announced, as a live region's
// is.
@Composable
fun Callout(
    notice: Notice,
    modifier: Modifier = Modifier,
    action: CalloutAction? = null,
    host: CalloutHost = CalloutHost.Page,
) {
    val colors = TelephoneTheme.colors
    // At the largest text the symbol goes above the words, so the words keep the width.
    val stacked = largestText()
    val semantics = modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }
    SurfaceCard(host.pickFill(), semantics) {
        val content: @Composable () -> Unit = {
            Icon(notice.symbol, contentDescription = null, tint = notice.tone.pickInk(colors))
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Tokens.Space.x1)) {
                notice.title?.let { Text(it, style = Tokens.Typography.bodyStrong, color = colors.textPrimary) }
                Text(
                    notice.message,
                    style = Tokens.Typography.supporting,
                    color = if (notice.title == null) colors.textPrimary else colors.textSecondary,
                )
                action?.let {
                    TextButton(onClick = it.onClick, contentPadding = PaddingValues(Tokens.Space.x0)) {
                        Text(
                            it.label,
                            style = Tokens.Typography.smallButton,
                            color =
                                if (notice.tone ==
                                    CalloutTone.Destructive
                                ) {
                                    colors.statusDestructive
                                } else {
                                    colors.textPrimary
                                },
                        )
                    }
                }
            }
        }
        if (stacked) {
            Column(Modifier.padding(Tokens.Space.x4), verticalArrangement = Arrangement.spacedBy(Tokens.Space.x2)) {
                content()
            }
        } else {
            Row(Modifier.padding(Tokens.Space.x4), horizontalArrangement = Arrangement.spacedBy(Tokens.Space.x3)) {
                content()
            }
        }
    }
}

// What a callout says: its symbol, its words and, above them, its title, in its tone.
data class Notice(
    val symbol: ImageVector,
    val message: String,
    val title: String? = null,
    val tone: CalloutTone = CalloutTone.Plain,
)

// What a callout sits on.
enum class CalloutHost {
    // A page, which the raised card stands out from.
    Page,

    // A raised surface, such as a list's container, which the inset fill stands out from.
    Raised,
    ;

    @Composable
    @ReadOnlyComposable
    internal fun pickFill(): Color =
        when (this) {
            Page -> raisedSurface()
            Raised -> insetSurface()
        }
}

// What a callout's words are.
enum class CalloutTone {
    // An explanation.
    Plain,

    // A caution: something waits or may not work, in the amber of a status that waits.
    Warning,

    // A loss: something will be gone.
    Destructive,
    ;

    internal fun pickInk(colors: TokenColors): Color =
        when (this) {
            Plain -> colors.textSecondary
            Warning -> colors.statusOffline
            Destructive -> colors.statusDestructive
        }
}

// The one quiet action under a callout's or an empty state's words.
class CalloutAction(
    val label: String,
    val onClick: () -> Unit,
)

// RaisedCard is Material's card on the raised surface, lighter than the page (R-1), never the filled card's inset grey:
// surface.screen.raised on a screen, surface.modal.raised in a sheet.
@Composable
fun RaisedCard(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    SurfaceCard(raisedSurface(), modifier, content)
}

// SurfaceCard is Material's card in a step of the surface ladder.
@Composable
private fun SurfaceCard(
    fill: Color,
    modifier: Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    Card(
        modifier = modifier,
        shape = RoundedCornerShape(Tokens.Radius.card),
        colors = CardDefaults.cardColors(containerColor = fill, contentColor = TelephoneTheme.colors.textPrimary),
        content = content,
    )
}

// Whether what is drawn is in a sheet, which Sheet provides, so a raised surface takes the modal ladder's step.
internal val localModal = compositionLocalOf { false }

@Composable
@ReadOnlyComposable
private fun raisedSurface(): Color =
    if (localModal.current) TelephoneTheme.colors.surfaceModalRaised else TelephoneTheme.colors.surfaceScreenRaised

// The inset fill set into a raised surface: surface.modal.inset in a sheet, surface.screen.inset on a screen.
@Composable
@ReadOnlyComposable
private fun insetSurface(): Color =
    if (localModal.current) TelephoneTheme.colors.surfaceModalInset else TelephoneTheme.colors.surfaceScreenInset

@BoardPreviews
@Composable
private fun CalloutPreview() {
    val margin = Modifier.padding(horizontal = Tokens.Layout.screenMarginList)
    Board(Page.Screen) {
        Sample("An explanation") {
            Callout(
                Notice(
                    Symbols.lock,
                    "Your chat history stays on your phone. Chats you memorise are processed by us and OpenAI, " +
                        "which normally keeps them up to 30 days.",
                ),
                margin,
            )
        }
        Sample("Titled, with an action") {
            Callout(
                Notice(
                    Symbols.pauseCircle,
                    "It paused itself to save this month's usage. 1,240 of 5,000 messages read.",
                    title = "Memory import paused",
                ),
                margin,
                CalloutAction("Resume") {},
            )
        }
        Sample("A caution, and a loss") {
            Column(margin, verticalArrangement = Arrangement.spacedBy(Tokens.Layout.item)) {
                Callout(
                    Notice(
                        Symbols.wifiOff,
                        "Waiting for the network. Messages will send when you're back online.",
                        tone = CalloutTone.Warning,
                    ),
                )
                Callout(
                    Notice(
                        Symbols.delete,
                        "Every memory from this chat stops feeding suggestions.",
                        title = "Clear this chat's memories",
                        tone = CalloutTone.Destructive,
                    ),
                    action = CalloutAction("Clear memories") {},
                )
            }
        }
        Sample("On a raised list, set in above its rows") { RaisedListSample() }
    }
}

// A callout set into a raised list above its first row, as a list's failure is.
@Composable
private fun RaisedListSample() {
    Column(
        Modifier
            .background(TelephoneTheme.colors.surfaceScreenRaised)
            .padding(horizontal = Tokens.Layout.screenMarginList),
    ) {
        Callout(
            Notice(Symbols.warning, "Chats stopped updating", tone = CalloutTone.Warning),
            Modifier.padding(vertical = Tokens.Space.x2),
            host = CalloutHost.Raised,
        )
        ChatListRow(makeSampleChat("Wei Jie", "WJ", makeSamplePreview("Sent you the slides")), "9:41 AM")
    }
}
