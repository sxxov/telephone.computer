package computer.telephone.designsystem

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color

// SpaceTile is a Space's icon: the first letter of its name on the Space's own colour (C135), or on the monogram grey
// until it has one, at an avatar's size. It is decoration: the name beside it says which Space.
@Composable
fun SpaceTile(
    name: String,
    tint: SpaceTint?,
    size: AvatarSize,
    modifier: Modifier = Modifier,
) {
    val colors = TelephoneTheme.colors
    Row(modifier) {
        Monogram(
            text = initials(name).take(1),
            symbol = Symbols.stacks,
            size = size.dp,
            ink = tint?.ink(colors) ?: colors.contentAvatarInitials,
            fill = tint?.fill(colors) ?: colors.contentAvatarFill,
        )
    }
}

// The colours a Space may take.
enum class SpaceTint {
    Blue,
    Orange,
    Green,
    Purple,
    Pink,
    Teal,
    ;

    internal fun fill(colors: TokenColors): Color =
        when (this) {
            Blue -> colors.contentSpaceBlueFill
            Orange -> colors.contentSpaceOrangeFill
            Green -> colors.contentSpaceGreenFill
            Purple -> colors.contentSpacePurpleFill
            Pink -> colors.contentSpacePinkFill
            Teal -> colors.contentSpaceTealFill
        }

    internal fun ink(colors: TokenColors): Color =
        when (this) {
            Blue -> colors.contentSpaceBlueInk
            Orange -> colors.contentSpaceOrangeInk
            Green -> colors.contentSpaceGreenInk
            Purple -> colors.contentSpacePurpleInk
            Pink -> colors.contentSpacePinkInk
            Teal -> colors.contentSpaceTealInk
        }
}

@BoardPreviews
@Composable
private fun SpaceTilePreview() {
    val names = listOf("Family", "Office", "Garden", "Studio", "Pals", "Team")
    Board(Page.Screen) {
        Sample("Each colour, at the list size") {
            Row(
                Modifier.padding(horizontal = Tokens.Layout.screenMarginList),
                horizontalArrangement = Arrangement.spacedBy(Tokens.Layout.item),
            ) {
                SpaceTint.entries.forEachIndexed { index, tint -> SpaceTile(names[index], tint, AvatarSize.List) }
            }
        }
        Sample("No colour yet, and the header size") {
            Row(
                Modifier.padding(horizontal = Tokens.Layout.screenMarginList),
                horizontalArrangement = Arrangement.spacedBy(Tokens.Layout.item),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                SpaceTile("Book club", tint = null, AvatarSize.List)
                SpaceTile("Family", SpaceTint.Green, AvatarSize.Header)
            }
        }
    }
}
