package computer.telephone.design.system

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

// EmptyState is what a screen shows with nothing in it, or once it stopped, centred in the room it is given: the same
// symbol, title, words and one action on both platforms (R-12), where iOS draws the system's unavailable view. The
// action is the screen's way forward, on the accent.
@Composable
fun EmptyState(
    symbol: ImageVector,
    title: String,
    modifier: Modifier = Modifier,
    message: String? = null,
    action: CalloutAction? = null,
) {
    val colors = TelephoneTheme.colors
    Column(
        modifier = modifier.fillMaxSize().padding(horizontal = Tokens.Layout.screenMarginList),
        verticalArrangement = Arrangement.spacedBy(Tokens.Space.x2, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(symbol, contentDescription = null, tint = colors.textSecondary, modifier = Modifier.size(Tokens.Size.hit))
        Text(title, style = Tokens.Typography.headingStrong, color = colors.textPrimary, textAlign = TextAlign.Center)
        message?.let {
            Text(it, style = Tokens.Typography.body, color = colors.textSecondary, textAlign = TextAlign.Center)
        }
        action?.let {
            Button(
                onClick = it.onClick,
                modifier = Modifier.padding(top = Tokens.Space.x2),
                colors =
                    ButtonDefaults.buttonColors(
                        containerColor = colors.accentFill,
                        contentColor = colors.textOnAccent,
                    ),
            ) {
                Text(it.label, style = Tokens.Typography.button)
            }
        }
    }
}

// The room a screen gives an empty state, which it fills, centred; a board has no screen to fill.
private const val SCREEN_ROOM = 640

@BoardPreviews
@Composable
private fun EmptyStatePreview() {
    val screen = Modifier.height(SCREEN_ROOM.dp)
    Board(Page.Screen) {
        Sample("Nothing yet, with the way forward") {
            EmptyState(
                Symbols.chat,
                "No chats yet",
                screen,
                message = "Link WhatsApp, Instagram or Messenger to see your chats here.",
                action = CalloutAction("Link an app") {},
            )
        }
        Sample("Stopped") {
            EmptyState(Symbols.warning, "Chats stopped updating", screen)
        }
    }
}
