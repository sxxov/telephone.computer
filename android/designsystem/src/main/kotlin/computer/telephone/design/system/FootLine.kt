package computer.telephone.design.system

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign

// FootLine says, in the composer's place, why a conversation has no composer, as the source draws its read-only line: a
// bar the width of the screen, so the words keep the most room per line, filling down behind the system's navigation
// bar as a bar does. It is at least as tall as the composer with its bottom inset, from the same sizes, so the
// timeline's bottom edge stays where it was when the composer gives way to it.
@Composable
fun FootLine(
    words: String,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier
            .fillMaxWidth()
            .background(TelephoneTheme.colors.surfaceBarConversation)
            .navigationBarsPadding()
            .heightIn(min = Tokens.Size.hit + composerBottomInset)
            .padding(horizontal = Tokens.Layout.screenMarginList, vertical = Tokens.Space.x3),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            words,
            style = Tokens.Typography.supporting,
            color = TelephoneTheme.colors.textSecondary,
            textAlign = TextAlign.Center,
        )
    }
}

@BoardPreviews
@Composable
private fun FootLinePreview() {
    Board(Page.Conversation) {
        Sample("A chat the source takes no message in") {
            FootLine("You can't send messages to this chat.")
        }
    }
}
