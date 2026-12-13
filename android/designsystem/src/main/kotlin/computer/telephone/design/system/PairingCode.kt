package computer.telephone.design.system

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign

// PairingCode is a code the person types into another app, as the network gave it (WhatsApp's XXXX-XXXX): large,
// each character the same width so a misread one stands out, and read aloud a character at a time.
@Composable
fun PairingCode(
    code: String,
    modifier: Modifier = Modifier,
) {
    val spoken = code.filter { it.isLetterOrDigit() }.toList().joinToString(" ")
    RaisedCard(modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = spoken }) {
        SelectionContainer {
            Text(
                code,
                style = Tokens.Typography.screenTitle.copy(fontFamily = FontFamily.Monospace),
                color = TelephoneTheme.colors.textPrimary,
                textAlign = TextAlign.Center,
                maxLines = 1,
                modifier = Modifier.fillMaxWidth().padding(vertical = Tokens.Space.x4),
            )
        }
    }
}

@BoardPreviews
@Composable
private fun PairingCodePreview() {
    Board(Page.Screen) {
        Sample("WhatsApp's pairing code") {
            PairingCode("K7Q2-9XMB", Modifier.padding(horizontal = Tokens.Layout.screenMarginList))
        }
    }
}
