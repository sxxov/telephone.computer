package computer.telephone.design.system

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign

// TimelineNote is a line the timeline itself says, centred between the bubbles as WhatsApp sets it: a day ("Today"), or
// a notice such as a group's change, in the secondary label on the bubble step.
@Composable
fun TimelineNote(
    text: String,
    modifier: Modifier = Modifier,
) {
    val colors = TelephoneTheme.colors
    Box(
        modifier
            .fillMaxWidth()
            .padding(top = Tokens.Layout.bubbleBetweenRuns),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text,
            style = Tokens.Typography.captionStrong,
            color = colors.textSecondary,
            textAlign = TextAlign.Center,
            modifier =
                Modifier
                    .background(colors.surfaceConversationBubble, RoundedCornerShape(Tokens.Radius.inlineCardInner))
                    .padding(horizontal = Tokens.Space.x3, vertical = Tokens.Space.x1_5),
        )
    }
}

@BoardPreviews
@Composable
private fun TimelineNotePreview() {
    Board(Page.Conversation) {
        Sample("A day, and a notice") {
            Column(Modifier.padding(horizontal = Tokens.Layout.screenMarginList)) {
                TimelineNote("Today")
                TimelineNote("Daniel changed the group name from \"Dinner\" to \"Family dinner on Saturday\"")
            }
        }
    }
}
