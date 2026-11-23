package computer.telephone.design.system

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier

// BubbleSkeleton stands for a message still arriving, such as an older page the source is still sending (C146): an
// alone bubble of its side's colour, with its words and time as skeleton bars at a typical message's size. lines is
// how many lines of words it stands for: one or two.
@Composable
fun BubbleSkeleton(
    mine: Boolean,
    modifier: Modifier = Modifier,
    lines: Int = 1,
) {
    Skeleton(active = true) {
        Bubble(makeSampleRow(if (lines > 1) LONG else SHORT, fromMe = mine), time = "00:00", modifier)
    }
}

private const val SHORT = "A message of a few words"
private const val LONG = "A message long enough to take a second line in the bubble"

@BoardPreviews
@Composable
private fun BubbleSkeletonPreview() {
    Board(Page.Conversation) {
        Sample("Messages still arriving: theirs and the person's own, one and two lines") {
            Column(Modifier.padding(horizontal = Tokens.Layout.screenMarginList)) {
                BubbleSkeleton(mine = false)
                BubbleSkeleton(mine = false, lines = 2)
                BubbleSkeleton(mine = true)
            }
        }
    }
}
