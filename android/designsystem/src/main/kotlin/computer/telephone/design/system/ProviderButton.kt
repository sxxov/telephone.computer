package computer.telephone.design.system

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign

// ProviderButton is an action that continues with an identity provider: the action button's secondary look, the
// provider's own mark ahead of the title at the mark's size, since a provider's guidelines draw the mark as its own.
@Composable
fun ProviderButton(
    title: String,
    mark: @Composable () -> Unit,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    ActionButtonSurface(onClick, modifier, Prominence.Secondary, enabled) {
        mark()
        Spacer(Modifier.width(Tokens.Space.x2))
        Text(title, style = Tokens.Typography.button, textAlign = TextAlign.Center)
    }
}

@BoardPreviews
@Composable
private fun ProviderButtonPreview() {
    Board(Page.Screen) {
        Sample("A provider's mark ahead of the title") {
            Column(
                Modifier.padding(horizontal = Tokens.Layout.actionArea),
                verticalArrangement = Arrangement.spacedBy(Tokens.Layout.item),
            ) {
                ProviderButton(
                    "Continue with a provider",
                    mark = { Icon(Symbols.add, contentDescription = null) },
                    onClick = {},
                )
            }
        }
        Sample("Disabled while an attempt runs") {
            ProviderButton(
                "Continue with a provider",
                mark = { Icon(Symbols.add, contentDescription = null) },
                onClick = {},
                modifier = Modifier.padding(horizontal = Tokens.Layout.actionArea),
                enabled = false,
            )
        }
    }
}
