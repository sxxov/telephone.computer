package computer.telephone.design.system

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign

// ActionButton is a screen's bottom action (R-4): Material's filled button, as wide as the screen's margins allow, the
// one primary action on the accent, a secondary one beside it on the page's quiet fill, or one that loses something on
// the destructive red. A disabled one takes the disabled fill and ink, whatever its prominence.
@Composable
fun ActionButton(
    title: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    prominence: Prominence = Prominence.Primary,
    enabled: Boolean = true,
) {
    ActionButtonSurface(onClick, modifier, prominence, enabled) {
        Text(title, style = Tokens.Typography.button, textAlign = TextAlign.Center)
    }
}

// ActionButtonSurface is the button's fill, shape and ink over its content, which an action with a mark shares.
@Composable
internal fun ActionButtonSurface(
    onClick: () -> Unit,
    modifier: Modifier,
    prominence: Prominence,
    enabled: Boolean,
    content: @Composable RowScope.() -> Unit,
) {
    val colors = TelephoneTheme.colors
    val (fill, ink) =
        when (prominence) {
            Prominence.Primary -> colors.accentFill to colors.textOnAccent
            Prominence.Secondary -> colors.surfaceScreenInset to colors.textPrimary
            Prominence.Destructive -> colors.statusDestructiveFill to colors.textOnDestructive
        }
    Button(
        onClick = onClick,
        modifier = modifier.fillMaxWidth().heightIn(min = Tokens.Size.hit),
        enabled = enabled,
        shape = CircleShape,
        colors =
            ButtonDefaults.buttonColors(
                containerColor = fill,
                contentColor = ink,
                disabledContainerColor = colors.stateDisabledFill,
                disabledContentColor = colors.textDisabled,
            ),
        content = content,
    )
}

// How prominent an action is.
enum class Prominence {
    // The screen's one primary action.
    Primary,

    // An action beside it.
    Secondary,

    // An action that loses something.
    Destructive,
}

@BoardPreviews
@Composable
private fun ActionButtonPreview() {
    Board(Page.Screen) {
        Sample("Primary, secondary and destructive") {
            Column(
                Modifier.padding(horizontal = Tokens.Layout.actionArea),
                verticalArrangement = Arrangement.spacedBy(Tokens.Layout.item),
            ) {
                ActionButton("Continue", onClick = {})
                ActionButton("Not now", onClick = {}, prominence = Prominence.Secondary)
                ActionButton("Delete Space", onClick = {}, prominence = Prominence.Destructive)
            }
        }
        Sample("Disabled until a chat is picked") {
            ActionButton(
                "Continue",
                onClick = {},
                modifier = Modifier.padding(horizontal = Tokens.Layout.actionArea),
                enabled = false,
            )
        }
    }
}
