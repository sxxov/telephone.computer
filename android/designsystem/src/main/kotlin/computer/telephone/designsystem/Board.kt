package computer.telephone.designsystem

import android.content.res.Configuration
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp

// The catalogue (RFC 6.5): every component's preview is its board, the states it takes on the surface it sits on, in
// light, dark and the largest text, which Roborazzi snapshots (src/test/snapshots) for the art director to judge. The
// boards match iOS's catalogue sample for sample, at the width of a Pixel phone.
@Preview(name = "Light", device = BOARD_DEVICE)
@Preview(name = "Dark", device = BOARD_DEVICE, uiMode = Configuration.UI_MODE_NIGHT_YES)
@Preview(name = "LargestText", device = BOARD_DEVICE, fontScale = LARGEST_FONT_SCALE)
internal annotation class BoardPreviews

// A board's phone: a Pixel 9's width and density, and the room to grow down past its height, so a board's snapshot,
// which is as tall as its samples, is never cut at the phone's height even at the largest text.
private const val BOARD_DEVICE = "spec:width=412dp,height=4000dp,dpi=420"

// The room a conversation gives its bottom inset on the board's phone, a Pixel 9, with the keyboard down: its height
// less the status bar, the conversation bar and the gesture bar. A sample of what fills that room is this tall.
internal val PHONE_ROOM = 775.dp

// The largest font scale the system's settings offer, which Android 14 and later scale nonlinearly. The boards draw
// at it, and so does a feature screen's preview or test of the largest text.
const val LARGEST_FONT_SCALE = 2f

// The surface a board's samples sit on, as their screen draws it.
internal enum class Page {
    // A screen's page, as the chat list and settings are.
    Screen,

    // The conversation's canvas.
    Conversation,
}

// A board: its samples, one under another, on their page, in the theme.
@Composable
internal fun Board(
    page: Page,
    samples: @Composable ColumnScope.() -> Unit,
) {
    TelephoneTheme {
        val colors = TelephoneTheme.colors
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .background(if (page == Page.Screen) colors.surfaceScreenBase else colors.surfaceConversationCanvas)
                    .padding(vertical = Tokens.Layout.section),
            verticalArrangement = Arrangement.spacedBy(Tokens.Layout.section),
            content = samples,
        )
    }
}

// One sample on a board: what state it shows, then the component, at the page's full width.
@Composable
internal fun Sample(
    title: String,
    content: @Composable () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Tokens.Layout.item)) {
        Text(
            text = title,
            style = Tokens.Typography.caption,
            color = TelephoneTheme.colors.textSecondary,
            modifier = Modifier.padding(horizontal = Tokens.Layout.screenMarginList),
        )
        content()
    }
}
